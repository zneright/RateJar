// RateJar live Testnet smoke test.
//
// Runs the core flow end to end against the contracts in
// deployments/testnet.json and prints a Stellar Expert link for every
// transaction:
//
//   1. Both signed relays push live USD/PHP quotes to oracle_guard
//   2. The owner deposits into the Emergency jar through its CAP-84 W... address
//   3. A Travel-Rule attestation is signed; its SHA-256 is bound to a new order
//   4. The owner creates a target-rate order (target just under the live rate)
//   5. SIMULATED glitch: both relays sign PHP 95.00; trigger_order is simulated
//      and must fail closed (RateOutOfBounds #110 or OracleJumpTooHigh #109);
//      live quotes are restored
//   6. The keeper triggers the order; it settles and splits into the jars
//   7. The family claims from the Groceries jar
//   8. The family records a receipt hash, then a revision (replaces_hash)
//   9. The family requests a one-time Emergency -> Utilities override and both
//      co-signers approve it in one transaction (2-of-2)
//
// Run after scripts/deploy-testnet.sh:  npm run smoke

import { randomBytes } from "node:crypto";
import { Keypair } from "@stellar/stellar-sdk";
import { createAttestation } from "../server/src/attestations.js";
import { dryRun, invoke, jarAddress, query, txUrl, type InvokeResult } from "../server/src/chain.js";
import { config, contractsConfigured } from "../server/src/config.js";
import { errorLabel } from "../server/src/errorDecoder.js";
import { currentQuote, formatRate, submitQuote, type Quote } from "../server/src/oracleRelay.js";
import { sha256Hex } from "../server/src/receipts.js";
import { loadKeypair } from "../server/src/signers.js";

const USDC = 10_000_000n; // 7 decimals
const JAR = { groceries: 1n, tuition: 2n, utilities: 3n, emergency: 4n };

const identity = (cliName: string, envVar: string): Keypair => loadKeypair({ cliName, envVar });

const owner = identity("ratejar-deployer", "OWNER_SECRET_KEY");
const family = identity("ratejar-family", "FAMILY_SECRET_KEY");
const cosignerA = identity("ratejar-cosigner-a", "COSIGNER_A_SECRET_KEY");
const cosignerB = identity("ratejar-cosigner-b", "COSIGNER_B_SECRET_KEY");
const keeper = loadKeypair(config.identities.keeper);

const vault = config.contracts.vault;
const guard = config.contracts.oracleGuard;
const token = config.contracts.token;
const links: [string, string][] = [];

function step(n: number, title: string): void {
  console.log(`\n\x1b[1m${n}. ${title}\x1b[0m`);
}

function record(label: string, res: InvokeResult<unknown>): void {
  links.push([label, res.url]);
  console.log(`   ✓ ${label}\n     ${res.url}`);
}

function usdc(units: bigint): string {
  const whole = units / USDC;
  const frac = (units % USDC).toString().padStart(7, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole.toString();
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function pushQuotes(quotes: Quote[], label: string): Promise<void> {
  for (const quote of quotes) {
    const res = await submitQuote(quote);
    if (res.error || !res.txHash) throw new Error(`${quote.source}: ${res.error ?? "no tx hash"}`);
    record(`${label} ${quote.source} ₱${formatRate(quote.rate)}`, { hash: res.txHash, url: txUrl(res.txHash), result: null });
  }
}

async function main(): Promise<void> {
  if (!contractsConfigured() || !token) {
    throw new Error("No deployment found. Run scripts/deploy-testnet.sh first.");
  }
  console.log("RateJar smoke test — Stellar Testnet");
  console.log(`  oracle_guard    ${guard}`);
  console.log(`  rate_jar_vault  ${vault}`);
  console.log(`  token           ${token} (${config.tokenMode === "test" ? "TUSDC test token" : "Circle Testnet USDC"})`);

  const balance = await query<bigint>(token, "balance", { id: owner.publicKey() });
  console.log(`  owner balance   ${usdc(balance)}`);
  if (balance < 10n * USDC) {
    throw new Error(
      `The owner needs at least 10 USDC. Get Testnet USDC at https://faucet.circle.com ` +
        `(Stellar Testnet, ${owner.publicKey()}) or redeploy with TOKEN_MODE=test.`,
    );
  }

  // 1 ------------------------------------------------------------------------
  step(1, "Signed relays push live USD/PHP quotes");
  const live = [(await currentQuote("relay_a"))!, (await currentQuote("relay_b"))!];
  await pushQuotes(live, "relay price");
  const quote = await query<{ rate: bigint; sources_used: number }>(guard, "peek_validated_rate");
  console.log(`   validated median ₱${formatRate(quote.rate)} from ${quote.sources_used} sources`);

  // 2 ------------------------------------------------------------------------
  step(2, "Deposit into the Emergency jar via its CAP-84 W... address");
  const emergencyW = jarAddress(vault, JAR.emergency);
  console.log(`   jar 4 address ${emergencyW}`);
  record(
    "deposit 3 USDC to Emergency",
    await invoke(vault, "deposit_to_jar", { from: owner.publicKey(), jar: emergencyW, amount: 3n * USDC }, owner),
  );

  // 3 ------------------------------------------------------------------------
  step(3, "Sign a Travel-Rule attestation (hashed parties only)");
  const attestation = createAttestation({
    partnerId: "demo-partner-ph",
    senderHash: sha256Hex(randomBytes(32)),
    recipientHash: sha256Hex(randomBytes(32)),
    amountUsdc: "5",
  });
  console.log(`   attestation SHA-256 ${attestation.hash}`);

  // 4 ------------------------------------------------------------------------
  step(4, "Create a target-rate padala order");
  const target = (quote.rate * 9_990n) / 10_000n; // 0.1% under the live median: armed now
  const spreadBps = 100;
  const floor = (((target * BigInt(10_000 - spreadBps)) / 10_000n) * 9_950n) / 10_000n;
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600);
  const created = await invoke<bigint>(
    vault,
    "create_order",
    {
      amount: 5n * USDC,
      target_rate: target,
      partner_spread_bps: spreadBps,
      min_effective_rate: floor,
      splits: [
        { jar_id: JAR.groceries, bps: 4000 },
        { jar_id: JAR.tuition, bps: 3000 },
        { jar_id: JAR.utilities, bps: 2000 },
        { jar_id: JAR.emergency, bps: 1000 },
      ],
      deadline_ts: deadline,
      fallback: { tag: "Refund", values: undefined },
      attestation_hash: Buffer.from(attestation.hash, "hex"),
    },
    owner,
  );
  const orderId = created.result;
  record(`create order #${orderId} (target ₱${formatRate(target)}, floor ₱${formatRate(floor)})`, created);

  // 5 ------------------------------------------------------------------------
  step(5, "SIMULATED glitch: relays sign ₱95.00 — the guard must fail closed");
  await sleep(1_100); // relay timestamps must strictly increase
  const now = Math.floor(Date.now() / 1000);
  const spike = (["relay_a", "relay_b"] as const).map<Quote>((source) => ({
    source,
    provider: "smoke test spike (simulated)",
    rate: 950_000_000n,
    observedAt: now,
    simulated: true,
    cached: false,
  }));
  await pushQuotes(spike, "SIMULATED spike");
  const blocked = await dryRun(vault, "trigger_order", { order_id: orderId }, keeper);
  if (blocked.ok) throw new Error("Expected trigger_order to be blocked during the spike");
  console.log(`   ✓ trigger_order blocked: ${errorLabel(blocked.error)} — ${blocked.error.message}`);
  // PHP 95 trips the guard's sanity band (RateOutOfBounds, max PHP 90) before
  // the max-jump check (OracleJumpTooHigh); either one is a correct fail-closed.
  if (!["RateOutOfBounds", "OracleJumpTooHigh"].includes(blocked.error.name)) {
    throw new Error(`Unexpected error during spike: ${errorLabel(blocked.error)}`);
  }
  await sleep(1_100);
  await pushQuotes(
    live.map((q) => ({ ...q, observedAt: Math.floor(Date.now() / 1000) })),
    "restore live",
  );

  // 6 ------------------------------------------------------------------------
  step(6, "Keeper triggers the order (permissionless)");
  record("trigger_order → Settled", await invoke(vault, "trigger_order", { order_id: orderId }, keeper));
  const order = await query<{ settled_rate: bigint; effective_rate: bigint; status: { tag: string } }>(
    vault,
    "order",
    { order_id: orderId },
  );
  console.log(
    `   status ${order.status.tag}, mid ₱${formatRate(order.settled_rate)}, effective ₱${formatRate(order.effective_rate)}`,
  );
  const jars = await query<{ id: bigint; kind: { tag: string }; balance: bigint }[]>(vault, "jars");
  for (const jar of jars) {
    console.log(`   jar ${jar.id} ${jar.kind.tag.padEnd(10)} ${usdc(jar.balance)} USDC  ${jarAddress(vault, jar.id)}`);
  }

  // 7 ------------------------------------------------------------------------
  step(7, "Family claims from the Groceries jar");
  record(
    "claim 1 USDC from Groceries",
    await invoke(vault, "claim_from_jar", { jar_id: JAR.groceries, amount: USDC }, family),
  );

  // 8 ------------------------------------------------------------------------
  step(8, "Record an encrypted receipt hash, then a revision");
  const original = randomBytes(32);
  const revision = randomBytes(32);
  const receiptArgs = (hash: Buffer, replaces?: Buffer) => ({
    uploader: family.publicKey(),
    jar_id: JAR.utilities,
    hash,
    amount_hint: 2n * USDC,
    category: { tag: "Utilities", values: undefined },
    role: { tag: "Family", values: undefined },
    replaces_hash: replaces,
  });
  record("record receipt", await invoke(vault, "record_receipt", receiptArgs(original), family));
  record("record revision (replaces_hash)", await invoke(vault, "record_receipt", receiptArgs(revision, original), family));

  // 9 ------------------------------------------------------------------------
  step(9, "One-time Emergency → Utilities override, approved 2-of-2 by co-signers");
  const requested = await invoke<bigint>(
    vault,
    "request_override",
    {
      requester: family.publicKey(),
      source_jar_id: JAR.emergency,
      target_jar_id: JAR.utilities,
      amount: USDC,
      note_hash: randomBytes(32),
      bill_receipt_hash: revision,
    },
    family,
  );
  record(`request override #${requested.result}`, requested);
  record(
    "approve override (co-signer A + co-signer B)",
    await invoke(
      vault,
      "approve_override",
      { override_id: requested.result, approvers: [cosignerA.publicKey(), cosignerB.publicKey()] },
      cosignerA,
      [cosignerB],
    ),
  );

  console.log("\n\x1b[1mAll steps passed.\x1b[0m Transactions:");
  for (const [label, url] of links) console.log(`  ${label}\n    ${url}`);
}

main().catch((error: unknown) => {
  console.error(`\n✗ ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
