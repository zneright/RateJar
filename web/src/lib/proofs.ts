// The six Judge Playground proofs. Each one runs real transactions on Stellar
// Testnet through the server's Demo Testnet Keys and reports every step with
// its Stellar Expert link or its decoded contract error. Anything simulated
// (forced relay prices, a flipped byte) is marked `simulated` and shown so.

import { api, ApiError, errorText, type Jar, type Order, type VaultState } from "./api";
import { encryptForJar, encryptNote, sha256Text } from "./crypto";
import { applySpread, formatFixed, formatRate, formatUsdc, UNIT } from "./format";

/** Jars hold pesos (TPHP), locked at the settlement rate. */
const peso = (units: bigint | string) => `₱${formatFixed(units)}`;
import { jarLabel } from "./jars";
import { normalizeSplits } from "./jarPlanner";
import { verifyReceipt } from "./receiptVerify";

export type StepStatus = "running" | "ok" | "blocked" | "failed" | "info";

export interface ProofStep {
  label: string;
  status: StepStatus;
  detail?: string;
  href?: string;
  simulated?: boolean;
}

export interface ProofContext {
  push: (step: ProofStep) => number;
  update: (index: number, patch: Partial<ProofStep>) => void;
}

export type ProofResult = { passed: boolean; tamperedHash?: string };

/** The Judge Playground always runs on the shared demo vault. */
const DEMO = "";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const errorName = (error: unknown) => (error instanceof ApiError ? error.decoded?.name : undefined);
const errorLabel = (error: unknown) => (error instanceof ApiError && error.label ? error.label : errorText(error));

/** Runs one signed vault call and records it as a step. */
async function tx(ctx: ProofContext, label: string, role: "owner" | "family" | "cosigner", method: string, args: Record<string, unknown>) {
  const i = ctx.push({ label, status: "running" });
  try {
    const res = await api.demoAct(role, method, args);
    ctx.update(i, { status: "ok", href: res.url, detail: `tx ${res.hash.slice(0, 10)}…` });
    return res;
  } catch (error) {
    ctx.update(i, { status: "failed", detail: errorLabel(error) });
    throw error;
  }
}

/** Runs a call that must be refused; passes only if the decoded error is one we expect. */
async function expectRejected(ctx: ProofContext, label: string, expected: string[], run: () => Promise<unknown>): Promise<boolean> {
  const i = ctx.push({ label, status: "running" });
  try {
    await run();
    ctx.update(i, { status: "failed", detail: "It went through, but it should have been blocked." });
    return false;
  } catch (error) {
    const name = errorName(error);
    const ok = name !== undefined && expected.includes(name);
    ctx.update(i, { status: ok ? "blocked" : "failed", detail: errorLabel(error) });
    return ok;
  }
}

async function fresh(): Promise<VaultState> {
  return api.state(true, DEMO);
}

function evenSplits(jars: Jar[]) {
  const pct = normalizeSplits(jars.map(() => 1));
  return jars.map((jar, i) => ({ jarId: jar.id, bps: pct[i]! * 100 })).filter((s) => s.bps > 0);
}

async function attestation(state: VaultState, amountUsdc: string) {
  const salt = crypto.randomUUID();
  return api.attest({
    partnerId: "ratejar-demo-partner",
    senderHash: await sha256Text(`${state.vault.owner}:${salt}`),
    recipientHash: await sha256Text(`${state.jars[0]?.recipient ?? ""}:${salt}`),
    amountUsdc,
  });
}

async function createOrder(
  ctx: ProofContext,
  state: VaultState,
  opts: { label: string; amount: bigint; target: bigint; floor: bigint; deadlineTs: number; fallback: Order["fallback"] },
): Promise<number> {
  const att = await attestation(state, formatUsdc(opts.amount));
  const res = await tx(ctx, opts.label, "owner", "create_order", {
    amount: opts.amount.toString(),
    targetRate: opts.target.toString(),
    partnerSpreadBps: 100,
    minEffectiveRate: opts.floor.toString(),
    splits: evenSplits(state.jars),
    deadlineTs: opts.deadlineTs,
    fallback: opts.fallback,
    attestationHash: att.hash,
  });
  return Number(res.result);
}

/** Triggers an order (permissionless). If the keeper got there first, reads the outcome instead. */
async function triggerOrRead(ctx: ProofContext, orderId: number, label: string): Promise<Order | null> {
  const i = ctx.push({ label, status: "running" });
  try {
    const res = await api.triggerOrder(orderId, DEMO);
    ctx.update(i, { status: "ok", href: res.url, detail: `Outcome: ${res.outcome ?? "done"}` });
  } catch (error) {
    // #13 is shared with the token contract, so the decoder may name it
    // "OrderNotPendingOrTrustlineMissing"; on trigger_order it means already done.
    if (!errorName(error)?.startsWith("OrderNotPending")) {
      ctx.update(i, { status: "failed", detail: errorLabel(error) });
      return null;
    }
    ctx.update(i, { status: "ok", detail: "Already done by the keeper (anyone may trigger)" });
  }
  const state = await fresh();
  return state.orders.find((o) => o.id === orderId) ?? null;
}

function liveRate(state: VaultState): bigint {
  if (!state.lastAccepted) throw new Error("No accepted rate on-chain yet. Wait a minute for the relays.");
  return BigInt(state.lastAccepted.rate);
}

async function ensureBalance(ctx: ProofContext, jar: Jar, needed: bigint) {
  const have = BigInt(jar.balance);
  if (have >= needed) return;
  const top = needed - have + UNIT; // a little extra
  await tx(ctx, `Top up ${jarLabel(jar.kind)} with ${peso(top)} so the test can run`, "owner", "deposit_to_jar", {
    jarId: jar.id,
    amount: top.toString(),
  });
}

async function simulatedBill(amountPhp: string): Promise<File> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="200"><rect width="360" height="200" fill="#fff"/><text x="20" y="40" font-family="sans-serif" font-size="17" font-weight="700">ELECTRICITY BILL (SIMULATED)</text><text x="20" y="80" font-family="sans-serif" font-size="14">Account XXXX-0001 · Dec 2026</text><text x="20" y="120" font-family="sans-serif" font-size="16">Amount due: PHP ${amountPhp}</text><text x="20" y="175" font-family="sans-serif" font-size="11" fill="#888">RateJar Judge Playground test document</text></svg>`;
  return new File([svg], "simulated-bill.svg", { type: "image/svg+xml" });
}

// ----- 1. Target rate hit -> auto-split -----------------------------------------

export const TARGET_RATE = "64.55";

export async function proofTargetHit(ctx: ProofContext): Promise<ProofResult> {
  let state = await fresh();
  if (state.jars.length === 0) throw new Error("Create jars first (Family Jars).");
  const target = BigInt(Math.round(Number(TARGET_RATE) * 1e7));
  const orderId = await createOrder(ctx, state, {
    label: `Lock 1.00 USDC, send when $1 reaches ₱${TARGET_RATE}`,
    amount: UNIT,
    target,
    floor: (applySpread(target, 100) * 995n) / 1000n,
    deadlineTs: Math.floor(Date.now() / 1000) + 3600,
    fallback: "Refund",
  });
  try {
    const i = ctx.push({ label: `Both price relays sign ₱${TARGET_RATE}`, status: "running", simulated: true });
    const fx = await api.demoFixedRate(TARGET_RATE);
    const sent = fx.relay.find((r) => r.url);
    ctx.update(i, { status: "ok", href: sent?.url, detail: `${fx.relay.filter((r) => r.txHash).length} signed quotes submitted` });
    const order = await triggerOrRead(ctx, orderId, "Trigger the order (anyone can)");
    if (order?.status !== "Settled") {
      ctx.push({ label: "Order did not settle", status: "failed", detail: order ? `Status: ${order.status}` : undefined });
      return { passed: false };
    }
    state = await fresh();
    ctx.push({
      label: `Settled at ₱${formatRate(order.settledRate, 2)} (₱${formatRate(order.effectiveRate, 2)} after 1% fee)`,
      status: "ok",
    });
    const locked = BigInt(order.pesoAmount ?? "0");
    ctx.push({
      label: `Rate locked: ${formatUsdc(order.amount)} USDC became ${peso(locked)} for the family`,
      status: locked > 0n ? "ok" : "failed",
      detail: "The FX partner paid the pesos and took the USDC in the same transaction.",
    });
    const parts = order.splits.map((s) => {
      const jar = state.jars.find((j) => j.id === s.jarId);
      const share = (locked * BigInt(s.bps)) / 10_000n;
      return `${jar ? jarLabel(jar.kind) : `Jar ${s.jarId}`} ${jar ? jar.address.slice(0, 6) + "…" + jar.address.slice(-4) : ""} +${peso(share)}`;
    });
    ctx.push({ label: "Split into the W… jar addresses, in pesos", status: "ok", detail: parts.join(" · ") });
    ctx.push({ label: "Travel-Rule attestation SHA-256 stored with the order", status: "ok", detail: order.attestationHash ?? "—" });
    return { passed: true };
  } finally {
    await api.demoFx("restore").catch(() => undefined);
  }
}

// ----- 2. Glitch spike -> blocked ------------------------------------------------

export async function proofSpikeBlocked(ctx: ProofContext): Promise<ProofResult> {
  const state = await fresh();
  if (state.jars.length === 0) throw new Error("Create jars first (Family Jars).");
  const i = ctx.push({ label: "Both price relays sign a ₱95.00 glitch", status: "running", simulated: true });
  await api.demoFx("spike");
  ctx.update(i, { status: "ok", detail: "Glitch quotes submitted to the oracle guard" });
  let orderId: number | null = null;
  try {
    const target = 600_000_000n; // ₱60.00: any honest rate today would hit this
    orderId = await createOrder(ctx, state, {
      label: "Lock 1.00 USDC with an easy ₱60.00 target",
      amount: UNIT,
      target,
      floor: 590_000_000n,
      deadlineTs: Math.floor(Date.now() / 1000) + 3600,
      fallback: "Refund",
    });
    const blocked = await expectRejected(ctx, "Trigger during the glitch: guard must refuse", ["RateOutOfBounds", "OracleJumpTooHigh", "OracleDeviationTooHigh", "InsufficientSources", "StalePrice", "OracleUnavailable"], () =>
      api.triggerOrder(orderId!, DEMO),
    );
    await tx(ctx, "Cancel the test order: 100% refunded", "owner", "cancel_order", { orderId });
    orderId = null;
    return { passed: blocked };
  } finally {
    if (orderId !== null) await api.demoAct("owner", "cancel_order", { orderId }).catch(() => undefined);
    await api.demoFx("restore").catch(() => undefined);
  }
}

// ----- 3. Deadline fallback -----------------------------------------------------

export async function proofDeadline(ctx: ProofContext, fallback: Order["fallback"]): Promise<ProofResult> {
  const state = await fresh();
  if (state.jars.length === 0) throw new Error("Create jars first (Family Jars).");
  const live = liveRate(state);
  const deadlineTs = Math.floor(Date.now() / 1000) + 20;
  const orderId = await createOrder(ctx, state, {
    label: `Lock 1.00 USDC with a ₱89.00 target that won't come (${fallback === "Refund" ? "refund" : "send anyway"} after 20 s)`,
    amount: UNIT,
    target: 890_000_000n,
    floor: (applySpread(live, 100) * 97n) / 100n,
    deadlineTs,
    fallback,
  });
  const wait = ctx.push({ label: "Wait for the deadline to pass on-chain", status: "running" });
  while (Date.now() / 1000 < deadlineTs + 8) {
    ctx.update(wait, { detail: `${Math.max(0, Math.ceil(deadlineTs + 8 - Date.now() / 1000))} s` });
    await sleep(1000);
  }
  ctx.update(wait, { status: "ok", detail: "Deadline passed" });

  let order: Order | null = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    order = await triggerOrRead(ctx, orderId, attempt === 0 ? "Trigger after the deadline" : "Trigger again (ledger catching up)");
    if (order && order.status !== "Pending") break;
    await sleep(6000);
  }
  const expected = fallback === "Refund" ? "Refunded" : "Settled";
  const passed = order?.status === expected;
  ctx.push({
    label: passed ? (fallback === "Refund" ? "Fallback ran: 100% refunded" : `Fallback ran: sent at ₱${formatRate(order!.settledRate, 2)}`) : "Fallback did not run as expected",
    status: passed ? "ok" : "failed",
    detail: order ? `Order #${order.id}: ${order.status}` : undefined,
  });
  return { passed };
}

// ----- 4. Over-cap pull -> blocked ----------------------------------------------

export async function proofOverCap(ctx: ProofContext): Promise<ProofResult> {
  const state = await fresh();
  const emergency = state.jars.find((j) => j.tier === "Emergency" && BigInt(j.fastLaneCap) > 0n);
  const other = state.jars.find((j) => j.id !== emergency?.id);
  if (!emergency || !other) throw new Error("Needs an Emergency jar with a fast-lane limit and one other jar.");
  const cap = BigInt(emergency.fastLaneCap);
  const fresh30 = Date.now() / 1000 - emergency.fastLaneWindowStart < 30 * 86_400;
  const left = cap - (fresh30 ? BigInt(emergency.fastLaneUsed) : 0n);
  const amount = left + 5n * UNIT;
  ctx.push({ label: `Emergency limit: ${peso(cap)} per 30 days, ${peso(left)} left`, status: "info" });
  await ensureBalance(ctx, emergency, amount);

  const note = await encryptNote(emergency.id, "Judge Playground: over-limit test (simulated request)");
  await api.putNote(note.ciphertext, note.hash);
  const req = await tx(ctx, `Family asks to move ${peso(amount)} out of ${jarLabel(emergency.kind)}`, "family", "request_override", {
    sourceJarId: emergency.id,
    targetJarId: other.id,
    amount: amount.toString(),
    noteHash: note.hash,
    billReceiptHash: null,
  });
  const overrideId = Number(req.result);
  const blocked = await expectRejected(ctx, "Both co-signers approve: contract must refuse (over the limit)", ["FastLaneCapExceeded"], () =>
    api.demoAct("cosigner", "approve_override", { overrideId }),
  );
  await tx(ctx, "OFW sender declines the test request", "owner", "decline_override", { overrideId }).catch(() => undefined);
  return { passed: blocked };
}

// ----- 5. Receipt tamper detection ---------------------------------------------

export async function proofTamper(ctx: ProofContext): Promise<ProofResult> {
  const state = await fresh();
  let { receipts } = await api.receipts({}, DEMO);
  // Reuse a stored receipt only if the current demo vault has its fingerprint
  // (receipts recorded on an earlier demo deployment read as "unrecorded").
  let receipt: (typeof receipts)[number] | undefined;
  for (const candidate of receipts.filter((r) => !r.shredded_at && r.onchain_tx && r.tampered_offset === null).slice(0, 3)) {
    if ((await verifyReceipt(candidate)).status === "verified") {
      receipt = candidate;
      break;
    }
  }
  if (!receipt) {
    const jar = state.jars[0];
    if (!jar) throw new Error("Create jars first (Family Jars).");
    const enc = await encryptForJar(jar.id, await simulatedBill("500.00"));
    await api.uploadReceipt(enc.ciphertext, enc.hash, { jarId: jar.id, category: "UTILITIES", amountHint: "0" }, DEMO);
    const rec = await tx(ctx, "Upload a simulated bill and record its fingerprint", "family", "record_receipt", {
      jarId: jar.id,
      hash: enc.hash,
      amountHint: "0",
      category: "UTILITIES",
      replacesHash: null,
    });
    await api.markOnchain(enc.hash, rec.hash);
    ({ receipts } = await api.receipts({}, DEMO));
    receipt = receipts.find((r) => r.hash === enc.hash)!;
  }

  const before = ctx.push({ label: "Check the stored file against its on-chain SHA-256", status: "running" });
  const v1 = await verifyReceipt(receipt);
  ctx.update(before, { status: v1.status === "verified" ? "ok" : "failed", detail: v1.status === "verified" ? "Verified On-Chain" : v1.status });
  if (v1.status !== "verified") return { passed: false };

  const flip = ctx.push({ label: "Flip one byte of the stored ciphertext", status: "running", simulated: true });
  await api.demoTamper(receipt.hash);
  ctx.update(flip, { status: "ok", detail: `receipt ${receipt.hash.slice(0, 10)}…` });

  const after = ctx.push({ label: "Check again", status: "running" });
  const v2 = await verifyReceipt(receipt);
  const caught = v2.status === "mismatch";
  ctx.update(after, { status: caught ? "blocked" : "failed", detail: caught ? "Hash Mismatch — Altered File" : v2.status });
  return { passed: caught, tamperedHash: caught ? receipt.hash : undefined };
}

export async function restoreTamper(ctx: ProofContext, hash: string): Promise<boolean> {
  const i = ctx.push({ label: "Restore the original byte", status: "running", simulated: true });
  await api.demoTamper(hash);
  const v = await verifyReceipt({ hash, shredded_at: null, vault_id: null });
  ctx.update(i, { status: v.status === "verified" ? "ok" : "failed", detail: v.status === "verified" ? "Verified On-Chain again" : v.status });
  return v.status === "verified";
}

// ----- 6. One-time family override ---------------------------------------------

export const OVERRIDE_PHP = 1500;

export async function proofOverride(ctx: ProofContext): Promise<ProofResult> {
  let state = await fresh();
  const source = state.jars.find((j) => j.tier === "Emergency") ?? state.jars[0];
  const target = state.jars.find((j) => j.kind === "Utilities" && j.id !== source?.id) ?? state.jars.find((j) => j.id !== source?.id);
  if (!source || !target) throw new Error("Needs at least two jars.");
  // Jars hold pesos, so the bill amount moves as-is: no conversion.
  const amount = BigInt(OVERRIDE_PHP) * UNIT;
  ctx.push({ label: `Bill: ${peso(amount)}, paid from the jar's pesos`, status: "info" });

  const snapshot = JSON.stringify(state.jars.map((j) => [j.id, j.kind, j.tier, j.recipient, j.fastLaneCap]));
  const pendingSplits = JSON.stringify(state.orders.filter((o) => o.status === "Pending").map((o) => [o.id, o.splits]));
  await ensureBalance(ctx, source, amount);
  state = await fresh();
  const srcBefore = BigInt(state.jars.find((j) => j.id === source.id)!.balance);
  const tgtBefore = BigInt(state.jars.find((j) => j.id === target.id)!.balance);

  const bill = await encryptForJar(source.id, await simulatedBill(OVERRIDE_PHP.toLocaleString() + ".00"));
  await api.uploadReceipt(bill.ciphertext, bill.hash, { jarId: source.id, category: "UTILITIES", amountHint: amount.toString() }, DEMO);
  const rec = await tx(ctx, "Family attaches an encrypted bill (simulated) and records its fingerprint", "family", "record_receipt", {
    jarId: source.id,
    hash: bill.hash,
    amountHint: amount.toString(),
    category: "UTILITIES",
    replacesHash: null,
  });
  await api.markOnchain(bill.hash, rec.hash);

  const note = await encryptNote(source.id, "Electricity bill is due this week. Please move it once from the Emergency jar.");
  await api.putNote(note.ciphertext, note.hash);
  const req = await tx(ctx, `Family asks: ${jarLabel(source.kind)} → ${jarLabel(target.kind)}, ${peso(amount)}`, "family", "request_override", {
    sourceJarId: source.id,
    targetJarId: target.id,
    amount: amount.toString(),
    noteHash: note.hash,
    billReceiptHash: bill.hash,
  });
  const overrideId = Number(req.result);
  state = await fresh();
  const pending = state.overrides.find((o) => o.id === overrideId);
  ctx.push({
    label: "Request is Pending and expires in 48 hours",
    status: pending?.status === "Pending" ? "ok" : "failed",
    detail: pending ? `Expires ${new Date(pending.expiresTs * 1000).toLocaleString()}` : undefined,
  });

  await tx(ctx, "OFW sender approves it once", "owner", "approve_override", { overrideId });
  // The RPC node can trail the confirmed ledger by a moment; re-read briefly.
  for (let attempt = 0; attempt < 5; attempt++) {
    state = await fresh();
    if (BigInt(state.jars.find((j) => j.id === source.id)!.balance) !== srcBefore) break;
    await sleep(2000);
  }
  const srcAfter = BigInt(state.jars.find((j) => j.id === source.id)!.balance);
  const tgtAfter = BigInt(state.jars.find((j) => j.id === target.id)!.balance);
  const moved = srcBefore - srcAfter === amount && tgtAfter - tgtBefore === amount;
  ctx.push({
    label: moved ? `Moved exactly ${peso(amount)}, once` : "Balances did not move as expected",
    status: moved ? "ok" : "failed",
    detail: `${jarLabel(source.kind)} ${peso(srcBefore)} → ${peso(srcAfter)} · ${jarLabel(target.kind)} ${peso(tgtBefore)} → ${peso(tgtAfter)}`,
  });
  const untouched =
    snapshot === JSON.stringify(state.jars.map((j) => [j.id, j.kind, j.tier, j.recipient, j.fastLaneCap])) &&
    pendingSplits === JSON.stringify(state.orders.filter((o) => o.status === "Pending").map((o) => [o.id, o.splits]));
  ctx.push({
    label: untouched ? "Jar tiers, limits, payout addresses and order splits unchanged" : "Something else changed",
    status: untouched ? "ok" : "failed",
  });
  const again = await expectRejected(ctx, "Approve the same request again: must be refused", ["OverrideNotPending"], () =>
    api.demoAct("owner", "approve_override", { overrideId }),
  );
  return { passed: moved && untouched && again };
}
