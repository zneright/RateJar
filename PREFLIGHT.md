# RateJar — Phase 1 Preflight Findings

Checked live on **2026-12-19** against Stellar Testnet (`https://soroban-testnet.stellar.org`, passphrase `Test SDF Network ; September 2015`). Every contract ID below was confirmed on-chain with `stellar contract info interface` and, where noted, by fetching the WASM and comparing its SHA-256 with the published manifest.

---

## 1. Local toolchain

| Tool | Required | Found | Status |
|---|---|---|---|
| `stellar` CLI | 30.0.1 | 30.0.1 (upgraded in Phase 2) | OK |
| Node | 22.12+ | 22.14.0 | OK |
| npm | — | 11.2.0 | OK |
| rustc / cargo | stable | 1.95.0 / 1.95.0 | OK |
| `wasm32v1-none` target | installed | installed | OK |
| git | — | 2.49.0 | OK |

Published versions confirmed on crates.io / npm:

- `soroban-sdk` **30.0.0** (2026-11-24) exists. 30.1.0 (2026-12-18) is newer; we stay on the pin.
- `stellar-cli` **30.0.1** (2026-11-03) exists. 30.1.0 (2026-12-16) is newer.
- `@stellar/stellar-sdk` **17.4.0** exists (needs Node ≥ 22.12.0). 17.5.0 is newer.

**Action (manual):** upgrade the CLI before Phase 2's `stellar contract build`:

```powershell
cargo install --locked stellar-cli@30.0.1
```

---

## 2. Reflector Testnet Fiat oracle — `PHP` is NOT available

Contract: `CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W` (Reflector contract `version` = 7)

| Call | Result |
|---|---|
| `base` | `{"Other":"USD"}` |
| `decimals` | `14` |
| `resolution` | `300` (5-minute updates) |
| `last_timestamp` | `1797623700` — **Unix seconds**, ~5 min behind wall clock at check time (feed is live) |
| `history_retention_period` | `86400` |
| `assets` | `EUR, GBP, CHF, CAD, MXN, ARS, BRL, THB, XAU` |
| `lastprice {"Other":"PHP"}` | **`null`** (`Option::None`) |
| `lastprice {"Other":"EUR"}` | `{"price":"107040000000000","timestamp":1797623700}` → 1.0704 USD per EUR |
| `fee_config` | `Some([CBULLEXCJPG2734I5V62IMZSCM3GOH3L55BHKNBIDRK2QIR5YH4SN6IJ, 2000000000])` |

**Denomination:** price = **USD per 1 unit of the asset**, scaled by `10^14`. If `PHP` were listed it would be USD-per-PHP (≈ 0.0172 × 10^14), so the guard must do a checked `i128` inversion to get PHP-per-USD. Reflector timestamps are in **seconds**; CAP-88 ledger close times are in milliseconds, so the guard must normalize units before staleness checks.

**`fee_config`:** this Reflector version has a fee configuration (a token contract plus an amount). Before Phase 2 we confirm whether contract-to-contract reads of `lastprice` are charged; if so, the vault must hold that token or we read Reflector off-chain only.

**Consequence:** the brief's "Reflector + secondary relay" dual-source median cannot use Reflector for `USD/PHP` on Testnet today. `oracle_guard` must treat Reflector's `None` as "source unavailable" and fail closed on it, which it already must.

### Fallback options (decision needed before Phase 2)

1. **Recommended — two independent signed relays plus a real Reflector adapter.** `oracle_guard` keeps its `Sep40` source pointed at Reflector (it returns `None` for PHP today and would start counting automatically if Reflector adds PHP). The median is taken over two Ed25519-signed relay sources fed from two different public FX APIs, each with its own keypair. Disclosed in the UI and README.
2. **Self-hosted SEP-40 test feed.** Deploy a small SEP-40-compatible "Test PHP feed" contract on Testnet that the keeper pushes to, and use it as the `Sep40` source alongside one signed relay. Same interface as Reflector, but it is our own feed and must be labeled as such.
3. **Single signed relay.** Simplest, but it removes the multi-source median, which is one of the tracks we claim. Not recommended.

---

## 3. Smart accounts — `stellar/smart-account-kit` and contract IDs

### What the brief's IDs actually are

| Brief | ID | What it is on Testnet | Use it? |
|---|---|---|---|
| "Wallet" | `CC4MVWB4GU2M7HALDMBSIUEY5NDH6POS7AM7FUKPCMYFISTHLM7WJKKR` | One **per-user wallet instance** (account WASM `c514d35e…`) deployed during the kit team's v0.8.0 rehearsal. There is no shared wallet contract: every user deploys their own account from the WASM hash. | **No** — use the WASM hash below |
| "Spending-Limit Policy" | `CAUYXA4KULY7CYM6LE6WAKSPFA7UQPI22VP3MOTYNF5B3XQT7ERRBYC6` | The **rehearsal** spending-limit policy (WASM `9bc17db0…`). The manifest says explicitly that rehearsal contracts "are not defaults". | **No** — use the canonical one below |

"v0.8.0" in the brief matches **OpenZeppelin `stellar-accounts` v0.8.0** (the contract set), not the `smart-account-kit` npm package version 0.8.0. Source: [`docs/deployments-stellar-accounts-0.8-2026-10-25.md`](https://github.com/stellar/smart-account-kit/blob/v0.11.1/docs/deployments-stellar-accounts-0.8-2026-10-25.md).

### Canonical Testnet contracts (stellar-accounts v0.8.0 set, current kit defaults)

| Component | Contract ID / hash | Verified |
|---|---|---|
| Smart account WASM (deploy per user) | `c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1` | matches `CC4MV…` instance hash |
| WebAuthn verifier | `CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F` | live, `verify`/`canonicalize_key` |
| Ed25519 verifier | `CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4` | live |
| Threshold policy | `CAZ2WFUDXGX265LOEARFEOYYUL6F4BYWXZLGUAWZNJY3MRFPNLSZVS4S` | WASM `f72a11de…` = manifest v0.8.0 |
| Spending-limit policy | `CC3CEYQAP6NPNFIYSWL5MVZRCPJZGWX4XO7WDEJOUVGO2FZX5OONYPA5` | WASM `9bc17db0…` = manifest v0.8.0 |
| Weighted-threshold policy | `CDBYLFLUNPAYGE3AHZSMB4TFWECFCCHX6CJFMFO6HRPKK2W5PFU2LCKE` | from manifest |
| Kit relayer proxy (OZ Channels behind it) | `https://smart-account-relayer-proxy.sdf-ecosystem.workers.dev` | from kit demo `.env.example` |

The verifiers were deliberately **not** redeployed for v0.8.0: a verifier address is part of each `External` signer's identity, so changing it would orphan existing passkeys.

### Policy error codes (read from the live interface)

- Spending limit: `SmartAccountNotInstalled 3220`, **`SpendingLimitExceeded 3221`**, `InvalidLimitOrPeriod 3222`, `NotAllowed 3223`, `HistoryCapacityExceeded 3224`, `AlreadyInstalled 3225`, `LessThanZero 3226`, **`OnlyCallContractAllowed 3227`**.
- Threshold: `SmartAccountNotInstalled 3200`, `InvalidThreshold 3201`, `NotAllowed 3202`, `AlreadyInstalled 3203`.
- v0.8.0 spending-limit lowers `MAX_HISTORY_ENTRIES` from 1000 to **815**. It is a `CallContract`-only policy (`#3227`), so it must never be attached to a `CreateContract` / `CreateContractExternalRef` rule — matches guardrail 3.

### Signer auth digest

All signers sign `auth_digest = sha256(signature_payload ++ context_rule_ids.to_xdr())`, never the raw payload; the kit computes it. Signers are `Delegated(G-address)` or `External(verifier, keyData)`. Kit 0.8.0's changelog adds "Reject the shared deterministic deployer as a delegated signer", in line with guardrail 2 (no `C...` address as `Delegated`).

### ⚠ Version conflict: kit npm 0.8.0 cannot use `@stellar/stellar-sdk` 17.4.0

| Kit npm version | Date | `@stellar/stellar-sdk` | Notes |
|---|---|---|---|
| 0.8.0 | 2026-09-08 | `^16.3.0` (peer) | Pre-Protocol-30 XDR |
| 0.10.0 | 2026-10-26 | `^16.4.1` | Adds Protocol 30 XDR |
| **0.11.1** | 2026-12-09 | **`^17.4.0`** | **CAP-84 `W…` transfer recipients**, Node ≥ 22.12, Buffer-free browser build |

Pinning kit 0.8.0 together with SDK 17.4.0 would install two SDK copies and break every kit call (the 0.10.0 changelog describes exactly this failure). **Recommendation:** use `smart-account-kit@0.11.1` (with `smart-account-kit-bindings@0.6.0`), which matches our SDK pin and adds CAP-84 support, while using the stellar-accounts **v0.8.0** contract set above. This needs your OK because it changes a pinned version in the brief.

Other notes from the kit docs: the SDK, demo, relayer proxy and indexer have **no independent third-party audit** (README / SECURITY.md) — disclose in the README.

---

## 4. Circle Testnet USDC (SAC)

```text
stellar contract id asset --asset USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5 --network testnet
CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA
```

The SAC is deployed: `name` = `USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`, `decimals` = `7`. Test USDC comes from Circle's faucet (`https://faucet.circle.com`, Stellar Testnet) after adding a trustline. If the faucet is unavailable we fall back to a clearly labeled SEP-41 test token.

---

## 5. CAP-88 millisecond close times — what contracts actually see

Found during Phase 2. CAP-88 adds `closeTimeMs` to each ledger header (in `scpValue.ext`, strictly monotonic), but **contracts still read whole seconds**: `env.ledger().timestamp()` returns the whole-second `closeTime`, and `soroban-sdk` 30.0.0 has no millisecond accessor. Transaction time bounds, `minSeqAge` and claimable-balance predicates also stay in seconds. Sources: [Ledgers → Close time](https://developers.stellar.org/docs/learn/fundamentals/stellar-data-structures/ledgers#close-time), [CAP-88](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0088.md).

So on-chain staleness, order deadlines and the 48-hour override expiry are enforced in **seconds**. Milliseconds can be used only off-chain (keeper scheduling, UI countdowns read from ledger headers). The README must describe the CAP-88 track that way.

---

## 6. Decisions (resolved 2026-12-19)

All three accepted as recommended: two signed relays + Reflector adapter; `smart-account-kit@0.11.1` with stellar-accounts v0.8.0 contracts; CLI upgraded to 30.0.1. Original options kept below for the record.

1. **Oracle fallback** for missing Reflector `PHP` — recommended option 1 (two signed relays + live Reflector adapter).
2. **Kit version** — recommended `smart-account-kit@0.11.1` with stellar-accounts v0.8.0 contracts (instead of npm 0.8.0).
3. **CLI** — upgrade to `stellar-cli 30.0.1` locally.
