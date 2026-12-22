#!/usr/bin/env bash
# RateJar — idempotent Testnet deployment.
#
# Builds both contracts, deploys oracle_guard and rate_jar_vault, registers
# the price sources, creates the four household jars, registers the two
# emergency co-signers, sets up trustlines, generates TypeScript bindings and
# writes the public results to deployments/testnet.json.
#
# Re-running is safe: a contract whose on-chain WASM hash already matches the
# local build is reused, and sources, jars, co-signers and trustlines are only
# added when missing. Pass --fresh to deploy new contract instances anyway.
#
# Keys live in the Stellar CLI keystore (`stellar keys ls`), never in this
# repository. Requires: stellar-cli 30.0.1, node 22.12+, npm install done.
#
# Environment:
#   TOKEN_MODE=circle  (default) Circle Testnet USDC; fund via https://faucet.circle.com
#   TOKEN_MODE=test    Issue a clearly labeled "TUSDC" test asset and mint it to the demo accounts
#
# Jars hold TPHP, a test peso token from the test issuer. The keeper account
# doubles as the simulated FX / cash-out partner: it holds TPHP and lets each
# vault draw pesos at settlement (allowance), receiving the USDC in return.
#
#   JARS=none          Leave the vault without jars (the family creates them in the app);
#                      default JARS=demo creates Groceries, Tuition, Utilities, Emergency
set -euo pipefail

cd "$(dirname "$0")/.."

NETWORK=testnet
# The CLI also reads .env, where an unquoted passphrase does not parse. Set both
# here so the script never depends on it.
export STELLAR_RPC_URL=https://soroban-testnet.stellar.org
export STELLAR_NETWORK_PASSPHRASE="Test SDF Network ; September 2015"
TOKEN_MODE_FROM_ENV="${TOKEN_MODE:-}"
TOKEN_MODE="${TOKEN_MODE:-circle}"
FRESH=0
[[ "${1:-}" == "--fresh" ]] && FRESH=1

STATE_DIR=deployments
STATE_FILE="$STATE_DIR/testnet.json"
WASM_DIR=contracts/target/wasm32v1-none/release
EXPLORER=https://stellar.expert/explorer/testnet

REFLECTOR_FIAT=CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W
CIRCLE_USDC_ISSUER=GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5

# Demo identities (Testnet only). The deployer is also the demo OFW owner.
DEPLOYER=ratejar-deployer
KEEPER=ratejar-keeper
FAMILY=ratejar-family
COSIGNER_A=ratejar-cosigner-a
COSIGNER_B=ratejar-cosigner-b
RELAY_A=ratejar-relay-a
RELAY_B=ratejar-relay-b
TEST_ISSUER=ratejar-test-issuer

log() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
info() { printf '    %s\n' "$*"; }

# The hosted server signs with the keeper key too, so a sequence number can be
# taken between building and sending. TxBadSeq means the transaction was never
# applied, so only that error is retried.
resend() { # resend <command...>
  local attempt err status
  err=$(mktemp)
  for attempt in 1 2 3 4 5; do
    status=0
    "$@" 2>"$err" || status=$?
    if [[ $status -eq 0 ]] || ! grep -q TxBadSeq "$err"; then break; fi
    sleep $((attempt * 2))
  done
  cat "$err" >&2
  rm -f "$err"
  return "$status"
}

invoke() { # invoke <contract> <source> <fn> [args...]
  local id=$1 src=$2
  shift 2
  resend stellar contract invoke --network "$NETWORK" --id "$id" --source-account "$src" -- "$@"
}

view() { # view <contract> <fn> [args...]  (simulation only)
  local id=$1
  shift
  stellar contract invoke --network "$NETWORK" --id "$id" --source-account "$DEPLOYER" --send=no -- "$@"
}

state_get() { # state_get <key>
  [[ -f "$STATE_FILE" ]] || return 0
  node -e 'const s=require("./'"$STATE_FILE"'");const v=s[process.argv[1]];if(v!==undefined)process.stdout.write(String(v))' "$1"
}

state_set() { # state_set <key> <value>  (saved immediately so a re-run resumes)
  mkdir -p "$STATE_DIR"
  node scripts/lib/write-state.mjs "$STATE_FILE" "$1=$2" >/dev/null
}

raw_pubkey_hex() { # raw_pubkey_hex <G...>
  node -e 'const {StrKey}=require("@stellar/stellar-sdk");process.stdout.write(Buffer.from(StrKey.decodeEd25519PublicKey(process.argv[1])).toString("hex"))' "$1"
}

ensure_identity() { # ensure_identity <name>
  if ! stellar keys public-key "$1" >/dev/null 2>&1; then
    info "creating Testnet identity $1 (funded by Friendbot)"
    stellar keys generate "$1" --network "$NETWORK" --fund >/dev/null
  else
    stellar keys fund "$1" --network "$NETWORK" >/dev/null 2>&1 || true
  fi
}

deploy_if_needed() { # deploy_if_needed <state-key> <wasm> [constructor args...]
  local key=$1 wasm=$2
  shift 2
  local local_hash existing on_chain
  local_hash=$(stellar contract info hash --wasm "$wasm")
  existing=$(state_get "$key")
  if [[ $FRESH -eq 0 && -n "$existing" ]]; then
    on_chain=$(stellar contract info hash --network "$NETWORK" --contract-id "$existing" 2>/dev/null || true)
    if [[ "$on_chain" == "$local_hash" ]]; then
      info "$key: reusing $existing (WASM unchanged)" >&2
      echo "$existing"
      return
    fi
    info "$key: on-chain WASM differs from the local build; deploying a new instance" >&2
  fi
  # Testnet RPC sometimes times out on submission. Retry; at worst a timed-out
  # attempt that did land leaves one unused instance behind.
  local id attempt
  for attempt in 1 2 3; do
    if id=$(stellar contract deploy --network "$NETWORK" --source-account "$DEPLOYER" --wasm "$wasm" -- "$@"); then
      state_set "$key" "$id"
      echo "$id"
      return
    fi
    info "$key: deploy attempt $attempt failed; retrying in 15s" >&2
    sleep 15
  done
  echo "$key: deploy failed 3 times; re-run the script to continue" >&2
  exit 1
}

# ---------------------------------------------------------------------------
# Keep the token mode of an existing deployment unless TOKEN_MODE is set
# explicitly, so a plain re-run cannot switch tokens under a live vault.
saved_mode=$(state_get token_mode)
if [[ -n "$saved_mode" && -z "$TOKEN_MODE_FROM_ENV" ]]; then TOKEN_MODE=$saved_mode; fi

log "Checking tools"
stellar -V | head -1
[[ "$(stellar -V | head -1)" == stellar\ 30.* ]] || { echo "stellar-cli 30.x required"; exit 1; }
node -v

log "Building contracts"
stellar contract build --manifest-path contracts/Cargo.toml >/dev/null
info "$(stellar contract info hash --wasm $WASM_DIR/oracle_guard.wasm)  oracle_guard.wasm"
info "$(stellar contract info hash --wasm $WASM_DIR/rate_jar_vault.wasm)  rate_jar_vault.wasm"

log "Preparing Testnet identities"
for id in $DEPLOYER $KEEPER $FAMILY $COSIGNER_A $COSIGNER_B $RELAY_A $RELAY_B; do
  ensure_identity "$id"
  info "$id  $(stellar keys public-key "$id")"
done
DEPLOYER_G=$(stellar keys public-key $DEPLOYER)
KEEPER_G=$(stellar keys public-key $KEEPER)
FAMILY_G=$(stellar keys public-key $FAMILY)
COSIGNER_A_G=$(stellar keys public-key $COSIGNER_A)
COSIGNER_B_G=$(stellar keys public-key $COSIGNER_B)
RELAY_A_HEX=$(raw_pubkey_hex "$(stellar keys public-key $RELAY_A)")
RELAY_B_HEX=$(raw_pubkey_hex "$(stellar keys public-key $RELAY_B)")

# ---------------------------------------------------------------------------
log "Token ($TOKEN_MODE)"
if [[ "$TOKEN_MODE" == "test" ]]; then
  ensure_identity $TEST_ISSUER
  ISSUER_G=$(stellar keys public-key $TEST_ISSUER)
  ASSET="TUSDC:$ISSUER_G"
  TOKEN_LABEL="TUSDC (RateJar test token, not Circle USDC)"
else
  ASSET="USDC:$CIRCLE_USDC_ISSUER"
  TOKEN_LABEL="Circle Testnet USDC"
fi
TOKEN_ID=$(stellar contract id asset --network "$NETWORK" --asset "$ASSET")
if ! stellar contract info hash --network "$NETWORK" --contract-id "$TOKEN_ID" >/dev/null 2>&1 \
  && ! view "$TOKEN_ID" decimals >/dev/null 2>&1; then
  info "deploying the Stellar Asset Contract for $ASSET"
  stellar contract asset deploy --network "$NETWORK" --source-account "$DEPLOYER" --asset "$ASSET" >/dev/null
fi
info "$TOKEN_LABEL  $TOKEN_ID"

for id in $DEPLOYER $FAMILY $COSIGNER_A $COSIGNER_B $KEEPER; do
  resend stellar tx new change-trust --network "$NETWORK" --source-account "$id" --line "$ASSET" >/dev/null
done
info "trustlines ready for owner, family, co-signers and keeper"

# Test peso token (always from the test issuer: there is no PHP stablecoin on Testnet).
ensure_identity $TEST_ISSUER
PESO_ASSET="TPHP:$(stellar keys public-key $TEST_ISSUER)"
PESO_ID=$(stellar contract id asset --network "$NETWORK" --asset "$PESO_ASSET")
if ! view "$PESO_ID" decimals >/dev/null 2>&1; then
  info "deploying the Stellar Asset Contract for $PESO_ASSET"
  stellar contract asset deploy --network "$NETWORK" --source-account "$DEPLOYER" --asset "$PESO_ASSET" >/dev/null
fi
for id in $DEPLOYER $FAMILY $COSIGNER_A $COSIGNER_B $KEEPER; do
  resend stellar tx new change-trust --network "$NETWORK" --source-account "$id" --line "$PESO_ASSET" >/dev/null
done
info "TPHP (RateJar test peso)  $PESO_ID"
peso_balance=$(view "$PESO_ID" balance --id "$KEEPER_G" | tr -d '"')
if (( peso_balance < 10000000000000 )); then # < 1,000,000 TPHP
  invoke "$PESO_ID" $TEST_ISSUER mint --to "$KEEPER_G" --amount 100000000000000 >/dev/null
  info "minted 10,000,000 TPHP to the FX partner (keeper)"
fi
owner_pesos=$(view "$PESO_ID" balance --id "$DEPLOYER_G" | tr -d '"')
if (( owner_pesos < 10000000000 )); then # < 1,000 TPHP (direct jar deposits in the demo and proofs)
  invoke "$PESO_ID" $TEST_ISSUER mint --to "$DEPLOYER_G" --amount 1000000000000 >/dev/null
  info "minted 100,000 TPHP to the demo owner"
fi

if [[ "$TOKEN_MODE" == "test" ]]; then
  balance=$(view "$TOKEN_ID" balance --id "$DEPLOYER_G" | tr -d '"')
  if (( balance < 1000000000 )); then # < 100 TUSDC
    invoke "$TOKEN_ID" $TEST_ISSUER mint --to "$DEPLOYER_G" --amount 10000000000 >/dev/null
    info "minted 1,000 TUSDC to the demo owner"
  fi
fi

# ---------------------------------------------------------------------------
log "oracle_guard"
GUARD_CONFIG='{"max_staleness_secs":900,"max_deviation_bps":200,"max_jump_bps":500,"min_sources":2,"min_rate":"400000000","max_rate":"900000000"}'
GUARD_ID=$(deploy_if_needed oracle_guard "$WASM_DIR/oracle_guard.wasm" \
  --admin "$DEPLOYER_G" --config "$GUARD_CONFIG")
info "oracle_guard  $GUARD_ID"

sources=$(view "$GUARD_ID" sources)
for hex in $RELAY_A_HEX $RELAY_B_HEX; do
  if [[ "$sources" != *"$hex"* ]]; then
    invoke "$GUARD_ID" $DEPLOYER add_source --source "{\"SignedRelay\":\"$hex\"}" >/dev/null
    info "registered signed relay $hex"
  fi
done
if [[ "$sources" != *"$REFLECTOR_FIAT"* ]]; then
  invoke "$GUARD_ID" $DEPLOYER add_source \
    --source "{\"Sep40\":{\"oracle\":\"$REFLECTOR_FIAT\",\"asset\":\"PHP\",\"decimals\":14,\"invert\":true}}" >/dev/null
  info "registered Reflector Testnet Fiat (PHP is not listed yet; counted automatically once it is)"
fi

if [[ "$(view "$GUARD_ID" last_accepted)" == "null" ]]; then
  anchor=$(node scripts/lib/live-rate.mjs)
  invoke "$GUARD_ID" $DEPLOYER set_anchor_rate --rate "$anchor" >/dev/null
  info "anchor rate set from live reference: $anchor (PHP per USD x 10^7)"
fi

# ---------------------------------------------------------------------------
log "rate_jar_vault"
# Reuse an existing vault only if it is wired to this run's token and guard;
# the WASM hash alone does not cover constructor arguments.
existing_vault=$(state_get rate_jar_vault)
if [[ $FRESH -eq 0 && -n "$existing_vault" ]]; then
  vault_config=$(view "$existing_vault" config 2>/dev/null || true)
  if [[ "$vault_config" != *"$TOKEN_ID"* || "$vault_config" != *"$GUARD_ID"* || "$vault_config" != *"$PESO_ID"* ]]; then
    info "rate_jar_vault: $existing_vault uses a different token or guard; deploying a new instance"
    state_set rate_jar_vault ""
  fi
fi
VAULT_ID=$(deploy_if_needed rate_jar_vault "$WASM_DIR/rate_jar_vault.wasm" \
  --owner "$DEPLOYER_G" --token "$TOKEN_ID" --peso_token "$PESO_ID" --fx_partner "$KEEPER_G" \
  --oracle_guard "$GUARD_ID" --receipt_recorder "$KEEPER_G")
info "rate_jar_vault  $VAULT_ID"

# The FX partner lets the vault draw pesos at settlement (the server renews
# this for every household vault too).
ledger=$(node scripts/lib/latest-ledger.mjs)
invoke "$PESO_ID" $KEEPER approve --from "$KEEPER_G" --spender "$VAULT_ID" \
  --amount 100000000000000 --live_until_ledger $((ledger + 500000)) >/dev/null
info "FX partner allowance set for the vault"

# JARS=demo (default) creates the four demo jars the smoke test uses.
# JARS=none leaves the vault empty so the family sets up its own jars in the app.
if [[ "${JARS:-demo}" == "none" ]]; then
  info "JARS=none: no jars created; set them up from Family Jars in the app"
elif [[ "$(view "$VAULT_ID" jars)" == "[]" ]]; then
  # Emergency fast lane: PHP 2,000 per 30 days (jars hold pesos).
  invoke "$VAULT_ID" $DEPLOYER create_jar --kind Groceries --tier Everyday --recipient "$FAMILY_G" --fast_lane_cap 0 >/dev/null
  invoke "$VAULT_ID" $DEPLOYER create_jar --kind Tuition --tier Locked --recipient "$FAMILY_G" --fast_lane_cap 0 >/dev/null
  invoke "$VAULT_ID" $DEPLOYER create_jar --kind Utilities --tier Everyday --recipient "$FAMILY_G" --fast_lane_cap 0 >/dev/null
  invoke "$VAULT_ID" $DEPLOYER create_jar --kind Emergency --tier Emergency --recipient "$FAMILY_G" --fast_lane_cap 20000000000 >/dev/null
  info "created jars 1-4: Groceries, Tuition, Utilities, Emergency"
fi

if [[ "$(view "$VAULT_ID" cosigners)" != *"$COSIGNER_A_G"* ]]; then
  invoke "$VAULT_ID" $DEPLOYER set_emergency_cosigners --cosigners "[\"$COSIGNER_A_G\",\"$COSIGNER_B_G\"]" >/dev/null
  info "registered emergency co-signers"
fi

# ---------------------------------------------------------------------------
log "TypeScript bindings"
stellar contract bindings typescript --network "$NETWORK" --contract-id "$GUARD_ID" \
  --output-dir bindings/oracle_guard --overwrite >/dev/null
stellar contract bindings typescript --network "$NETWORK" --contract-id "$VAULT_ID" \
  --output-dir bindings/rate_jar_vault --overwrite >/dev/null
info "bindings/oracle_guard, bindings/rate_jar_vault"

# ---------------------------------------------------------------------------
log "Uploading pq_guardian (CAP-87 post-quantum lock; each household deploys its own)"
PQ_GUARDIAN_WASM=$(stellar contract upload --network "$NETWORK" --source-account "$DEPLOYER" --wasm "$WASM_DIR/pq_guardian.wasm")
# A household vault is deployed from the uploaded vault WASM too.
stellar contract upload --network "$NETWORK" --source-account "$DEPLOYER" --wasm "$WASM_DIR/rate_jar_vault.wasm" >/dev/null

log "Writing $STATE_FILE"
mkdir -p "$STATE_DIR"
node scripts/lib/write-state.mjs "$STATE_FILE" \
  network="$NETWORK" \
  token_mode="$TOKEN_MODE" \
  token="$TOKEN_ID" \
  token_asset="$ASSET" \
  peso_token="$PESO_ID" \
  peso_asset="$PESO_ASSET" \
  fx_partner="$KEEPER_G" \
  oracle_guard="$GUARD_ID" \
  rate_jar_vault="$VAULT_ID" \
  reflector_fiat="$REFLECTOR_FIAT" \
  owner="$DEPLOYER_G" \
  keeper="$KEEPER_G" \
  family="$FAMILY_G" \
  cosigner_a="$COSIGNER_A_G" \
  cosigner_b="$COSIGNER_B_G" \
  relay_a_pubkey="$RELAY_A_HEX" \
  relay_b_pubkey="$RELAY_B_HEX" \
  oracle_guard_wasm="$(stellar contract info hash --wasm $WASM_DIR/oracle_guard.wasm)" \
  rate_jar_vault_wasm="$(stellar contract info hash --wasm $WASM_DIR/rate_jar_vault.wasm)" \
  household_vault_wasm="$(stellar contract info hash --wasm $WASM_DIR/rate_jar_vault.wasm)" \
  pq_guardian_wasm="$PQ_GUARDIAN_WASM"

log "Done"
cat <<EOF
    oracle_guard    $GUARD_ID
                    $EXPLORER/contract/$GUARD_ID
    rate_jar_vault  $VAULT_ID
                    $EXPLORER/contract/$VAULT_ID
    token           $TOKEN_ID ($TOKEN_LABEL)
                    $EXPLORER/contract/$TOKEN_ID

    Jar deposit addresses (CAP-84 muxed contract addresses):
EOF
for jar in 1 2 3 4; do
  printf '      jar %s  %s\n' "$jar" "$(node -e 'const s=require("@stellar/stellar-sdk");process.stdout.write(s.encodeMuxedContractAddress(process.argv[1],process.argv[2]))' "$VAULT_ID" "$jar")"
done
if [[ "$TOKEN_MODE" == "circle" ]]; then
  cat <<EOF

    Next: fund the demo owner with Circle Testnet USDC at https://faucet.circle.com
    (network: Stellar Testnet, address: $DEPLOYER_G), then run: npm run smoke
EOF
else
  echo
  echo "    Next: npm run smoke"
fi
