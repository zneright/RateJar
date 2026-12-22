// Permissionless keeper.
//
// `trigger_order` and `decline_or_expire_override` can be called by anyone;
// the contracts decide whether anything happens. The keeper simulates each
// candidate first and only submits calls that will succeed, so it never pays
// for a doomed transaction. Expected "not yet" outcomes (target not reached,
// override not expired) are skipped quietly; real failures are logged with
// their decoded error name.

import { dryRun, invoke, query } from "./chain.js";
import { config, contractsConfigured } from "./config.js";
import { db, nowSeconds } from "./db.js";
import { errorLabel } from "./errorDecoder.js";
import { runRelayCycle } from "./oracleRelay.js";
import { tryLoadKeypair } from "./signers.js";
import { ensurePesoAllowance, ensurePesoFloat } from "./fxPartner.js";

export interface KeeperEvent {
  kind: "trigger_order" | "expire_override";
  ref: number;
  outcome: "submitted" | "skipped" | "failed";
  detail?: string;
  txHash?: string;
}

interface OrderView {
  id: bigint;
  status: { tag: string };
  deadline_ts: bigint;
}

interface OverrideView {
  id: bigint;
  status: { tag: string };
  expires_ts: bigint;
}

const QUIET_SKIPS = new Set(["TargetNotReached", "EffectiveRateBelowFloor", "Frozen"]);
// Keyed "vault:id" so each household vault keeps its own progress.
const finishedOrders = new Set<string>();
const finishedOverrides = new Set<string>();

/** The demo vault plus every household vault. */
export function allVaults(): string[] {
  const rows = db.prepare("SELECT vault_id FROM households").all() as { vault_id: string }[];
  return [...new Set([config.contracts.vault, ...rows.map((r) => r.vault_id)].filter(Boolean))];
}

function log(event: KeeperEvent): KeeperEvent {
  db.prepare(
    "INSERT INTO keeper_log (kind, ref, outcome, detail, tx_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(event.kind, event.ref, event.outcome, event.detail ?? null, event.txHash ?? null, nowSeconds());
  // An outage logs a skip per order per cycle; keep the log bounded.
  db.prepare("DELETE FROM keeper_log WHERE id <= (SELECT MAX(id) FROM keeper_log) - 1000").run();
  return event;
}

async function sweepOrders(vault: string): Promise<KeeperEvent[]> {
  const keeper = tryLoadKeypair(config.identities.keeper);
  if (!keeper) return [];
  const count = Number(await query<bigint>(vault, "order_count"));
  const events: KeeperEvent[] = [];

  for (let id = 1; id <= count; id++) {
    if (finishedOrders.has(`${vault}:${id}`)) continue;
    const order = await query<OrderView>(vault, "order", { order_id: BigInt(id) });
    if (order.status.tag !== "Pending") {
      finishedOrders.add(`${vault}:${id}`);
      continue;
    }
    const sim = await dryRun(vault, "trigger_order", { order_id: BigInt(id) }, keeper);
    if (!sim.ok) {
      if (!QUIET_SKIPS.has(sim.error.name)) {
        events.push(log({ kind: "trigger_order", ref: id, outcome: "skipped", detail: errorLabel(sim.error) }));
      }
      continue;
    }
    try {
      const res = await invoke<{ tag: string }>(vault, "trigger_order", { order_id: BigInt(id) }, keeper);
      finishedOrders.add(`${vault}:${id}`);
      events.push(
        log({ kind: "trigger_order", ref: id, outcome: "submitted", detail: res.result?.tag, txHash: res.hash }),
      );
    } catch (error) {
      events.push(log({ kind: "trigger_order", ref: id, outcome: "failed", detail: String(error) }));
    }
  }
  return events;
}

async function sweepOverrides(vault: string): Promise<KeeperEvent[]> {
  const keeper = tryLoadKeypair(config.identities.keeper);
  if (!keeper) return [];
  const count = Number(await query<bigint>(vault, "override_count"));
  const now = BigInt(nowSeconds());
  const events: KeeperEvent[] = [];

  for (let id = 1; id <= count; id++) {
    if (finishedOverrides.has(`${vault}:${id}`)) continue;
    const request = await query<OverrideView>(vault, "override_request", { override_id: BigInt(id) });
    if (request.status.tag !== "Pending") {
      finishedOverrides.add(`${vault}:${id}`);
      continue;
    }
    if (request.expires_ts >= now) continue;
    try {
      const res = await invoke(
        vault,
        "decline_or_expire_override",
        { override_id: BigInt(id), decliner: undefined },
        keeper,
      );
      finishedOverrides.add(`${vault}:${id}`);
      events.push(log({ kind: "expire_override", ref: id, outcome: "submitted", txHash: res.hash }));
    } catch (error) {
      events.push(log({ kind: "expire_override", ref: id, outcome: "failed", detail: String(error) }));
    }
  }
  return events;
}

let running = false;

/** One full keeper pass. Safe to call concurrently: overlapping calls no-op. */
export async function runKeeperCycle(): Promise<KeeperEvent[]> {
  if (!contractsConfigured() || running) return [];
  running = true;
  try {
    const events: KeeperEvent[] = [];
    await ensurePesoFloat().catch((error) => console.warn(`[fx] peso float top-up failed: ${String(error).slice(0, 160)}`));
    for (const vault of allVaults()) {
      try {
        await ensurePesoAllowance(vault);
        events.push(...(await sweepOrders(vault)), ...(await sweepOverrides(vault)));
      } catch (error) {
        console.warn(`[keeper] ${vault.slice(0, 6)}… skipped: ${String(error).slice(0, 160)}`);
      }
    }
    return events;
  } finally {
    running = false;
  }
}

export function recentKeeperLog(limit = 50): unknown[] {
  return db.prepare("SELECT * FROM keeper_log ORDER BY id DESC LIMIT ?").all(limit);
}

export interface Status {
  relay: { lastRunAt: number | null; lastError: string | null };
  keeper: { lastRunAt: number | null; lastError: string | null };
}

export const status: Status = {
  relay: { lastRunAt: null, lastError: null },
  keeper: { lastRunAt: null, lastError: null },
};

/** Starts the relay and keeper loops. */
export function startBackgroundJobs(): void {
  if (!config.enableKeeper || !contractsConfigured()) return;
  const keeper = tryLoadKeypair(config.identities.keeper);
  if (!keeper) {
    console.warn("[keeper] no keeper key; relay and keeper loops are off");
    return;
  }

  const relayTick = async () => {
    try {
      const results = await runRelayCycle();
      status.relay.lastRunAt = nowSeconds();
      status.relay.lastError = results.find((r) => r.error && !r.simulated)?.error ?? null;
    } catch (error) {
      status.relay.lastError = String(error);
      console.error("[relay]", error);
    }
  };
  const keeperTick = async () => {
    try {
      await runKeeperCycle();
      status.keeper.lastRunAt = nowSeconds();
      status.keeper.lastError = null;
    } catch (error) {
      status.keeper.lastError = String(error);
      console.error("[keeper]", error);
    }
  };

  void relayTick();
  setInterval(relayTick, config.relayIntervalMs).unref();
  setTimeout(() => void keeperTick(), 5_000).unref();
  setInterval(keeperTick, config.keeperIntervalMs).unref();
  console.log(
    `[keeper] relay every ${config.relayIntervalMs / 1000}s, keeper every ${config.keeperIntervalMs / 1000}s`,
  );
}
