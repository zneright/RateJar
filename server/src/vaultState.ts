// Read-only snapshot of the live vault for the frontend: jars (with their
// CAP-84 W... deposit addresses), orders, overrides, co-signers and the last
// guard-accepted rate. One RPC sweep, cached briefly so polling UIs don't
// hammer Testnet RPC.

import { jarAddress, query, txUrl } from "./chain.js";
import { config, contractsConfigured } from "./config.js";

type Tagged = { tag: string };

interface RawJar {
  id: bigint;
  kind: Tagged;
  tier: Tagged;
  recipient: string;
  balance: bigint;
  fast_lane_cap: bigint;
  fast_lane_used: bigint;
  fast_lane_window_start: bigint;
}

interface RawOrder {
  id: bigint;
  owner: string;
  amount: bigint;
  target_rate: bigint;
  partner_spread_bps: number;
  min_effective_rate: bigint;
  splits: { jar_id: bigint; bps: number }[];
  deadline_ts: bigint;
  fallback: Tagged;
  attestation_hash: Uint8Array;
  status: Tagged;
  created_ts: bigint;
  settled_rate: bigint;
  effective_rate: bigint;
  /** Absent on vaults from before peso jars. */
  peso_amount?: bigint;
}

interface RawOverride {
  id: bigint;
  requester: string;
  source_jar_id: bigint;
  target_jar_id: bigint;
  amount: bigint;
  note_hash: Uint8Array;
  bill_receipt_hash?: Uint8Array | null;
  status: Tagged;
  created_ts: bigint;
  expires_ts: bigint;
}

const hex = (bytes: Uint8Array | null | undefined) => (bytes ? Buffer.from(bytes).toString("hex") : null);

/** JSON-safe numbers: token amounts and rates stay strings (i128). */
function mapJar(vault: string, jar: RawJar) {
  return {
    id: Number(jar.id),
    kind: jar.kind.tag,
    tier: jar.tier.tag,
    recipient: jar.recipient,
    balance: jar.balance.toString(),
    fastLaneCap: jar.fast_lane_cap.toString(),
    fastLaneUsed: jar.fast_lane_used.toString(),
    fastLaneWindowStart: Number(jar.fast_lane_window_start),
    address: jarAddress(vault, jar.id),
  };
}

function mapOrder(order: RawOrder) {
  return {
    id: Number(order.id),
    owner: order.owner,
    amount: order.amount.toString(),
    targetRate: order.target_rate.toString(),
    partnerSpreadBps: order.partner_spread_bps,
    minEffectiveRate: order.min_effective_rate.toString(),
    splits: order.splits.map((s) => ({ jarId: Number(s.jar_id), bps: s.bps })),
    deadlineTs: Number(order.deadline_ts),
    fallback: order.fallback.tag,
    attestationHash: hex(order.attestation_hash),
    status: order.status.tag,
    createdTs: Number(order.created_ts),
    settledRate: order.settled_rate.toString(),
    effectiveRate: order.effective_rate.toString(),
    pesoAmount: order.peso_amount !== undefined ? order.peso_amount.toString() : null,
  };
}

function mapOverride(request: RawOverride) {
  return {
    id: Number(request.id),
    requester: request.requester,
    sourceJarId: Number(request.source_jar_id),
    targetJarId: Number(request.target_jar_id),
    amount: request.amount.toString(),
    noteHash: hex(request.note_hash),
    billReceiptHash: hex(request.bill_receipt_hash ?? null),
    status: request.status.tag,
    createdTs: Number(request.created_ts),
    expiresTs: Number(request.expires_ts),
  };
}

export type VaultSnapshot = Awaited<ReturnType<typeof loadSnapshot>>;

async function range<T>(count: number, load: (id: bigint) => Promise<T>, limit = 50): Promise<T[]> {
  const first = Math.max(1, count - limit + 1);
  const ids = Array.from({ length: count - first + 1 }, (_, i) => BigInt(first + i));
  return Promise.all(ids.map(load));
}

/** Views added in later vault versions; null on a vault deployed before them. */
async function optionalAmount(vault: string, view: string): Promise<string | null> {
  try {
    return (await query<bigint>(vault, view)).toString();
  } catch (error) {
    if (String((error as Error)?.message ?? error).includes("has no method")) return null;
    throw error;
  }
}

async function loadSnapshot(vault: string) {
  const guard = config.contracts.oracleGuard;
  const [vaultConfig, jars, cosigners, orderCount, overrideCount, lastAccepted, pqGuardian, strayPesos, strayUsdc] = await Promise.all([
    query<{ owner: string; token: string; peso_token?: string; frozen: boolean; receipt_recorder: string }>(vault, "config"),
    query<RawJar[]>(vault, "jars"),
    query<string[]>(vault, "cosigners"),
    query<bigint>(vault, "order_count"),
    query<bigint>(vault, "override_count"),
    query<{ rate: bigint; timestamp: bigint; sources_used: number } | null>(guard, "last_accepted").catch(() => null),
    // Vaults deployed before the CAP-87 lock (the demo vault included) have no
    // `pq_guardian` function; contracts aren't upgradable, so report it as unsupported.
    query<string | null>(vault, "pq_guardian").then(
      (guardian) => ({ supported: true, guardian: guardian ?? null }),
      (error: unknown) => {
        if (String((error as Error)?.message ?? error).includes("has no method")) return { supported: false, guardian: null };
        throw error;
      },
    ),
    optionalAmount(vault, "unassigned_pesos"),
    optionalAmount(vault, "unassigned_usdc"),
  ]);
  const [orders, overrides] = await Promise.all([
    range(Number(orderCount), (id) => query<RawOrder>(vault, "order", { order_id: id })),
    range(Number(overrideCount), (id) => query<RawOverride>(vault, "override_request", { override_id: id })),
  ]);
  return {
    fetchedAt: Math.floor(Date.now() / 1000),
    vault: {
      id: vault,
      owner: vaultConfig.owner,
      token: vaultConfig.token,
      /** Jars hold this peso token; null on a vault from before peso jars (jars hold USDC). */
      pesoToken: vaultConfig.peso_token ?? null,
      frozen: vaultConfig.frozen,
      receiptRecorder: vaultConfig.receipt_recorder,
    },
    cosigners,
    /** CAP-87 post-quantum lock: an ML-DSA-65 guardian co-signs payout changes and unfreezing. */
    pqLock: pqGuardian,
    /** Tokens sent to the vault by a plain transfer, in no jar; null on older vaults. */
    unassigned: strayPesos === null || strayUsdc === null ? null : { pesos: strayPesos, usdc: strayUsdc },
    jars: jars.map((jar) => mapJar(vault, jar)),
    orders: orders.map(mapOrder).reverse(),
    overrides: overrides.map(mapOverride).reverse(),
    lastAccepted: lastAccepted
      ? {
          rate: lastAccepted.rate.toString(),
          timestamp: Number(lastAccepted.timestamp),
          sourcesUsed: lastAccepted.sources_used,
        }
      : null,
  };
}

const cache = new Map<string, { at: number; value: VaultSnapshot }>();
const inflight = new Map<string, Promise<VaultSnapshot>>();

/** Cached for 4 seconds per vault; `fresh` bypasses the cache after a write. */
export async function vaultSnapshot(fresh = false, vaultId = config.contracts.vault): Promise<VaultSnapshot | null> {
  if (!contractsConfigured() || !vaultId) return null;
  const hit = cache.get(vaultId);
  if (!fresh && hit && Date.now() - hit.at < 4_000) return hit.value;
  // A fresh read must not join a load that started before the caller's write.
  let load: Promise<VaultSnapshot>;
  if (fresh) load = loadSnapshot(vaultId);
  else {
    load =
      inflight.get(vaultId) ??
      loadSnapshot(vaultId).finally(() => {
        inflight.delete(vaultId);
      });
    inflight.set(vaultId, load);
  }
  const value = await load;
  cache.set(vaultId, { at: Date.now(), value });
  return value;
}

export function invalidateSnapshot(vaultId?: string): void {
  if (vaultId) cache.delete(vaultId);
  else cache.clear();
}

/** On-chain receipt record for a hash, or null when none is recorded. */
export async function onchainReceipt(hash: string, vaultId = config.contracts.vault) {
  const record = await query<{
    jar_id: bigint;
    amount_hint: bigint;
    category: Tagged;
    role: Tagged;
    replaces_hash?: Uint8Array | null;
    superseded_by?: Uint8Array | null;
    recorded_ts: bigint;
  } | null>(vaultId, "receipt", { hash: Buffer.from(hash, "hex") }).catch(() => null);
  if (!record) return null;
  return {
    hash,
    jarId: Number(record.jar_id),
    amountHint: record.amount_hint.toString(),
    category: record.category.tag,
    role: record.role.tag,
    replacesHash: hex(record.replaces_hash ?? null),
    supersededBy: hex(record.superseded_by ?? null),
    recordedTs: Number(record.recorded_ts),
  };
}

export { txUrl };
