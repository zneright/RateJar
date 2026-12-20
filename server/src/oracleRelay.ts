// Ed25519-signed USD/PHP relay feeding oracle_guard.
//
// Two independent relays, each with its own key and its own public FX API:
//   relay_a — frankfurter.app (European Central Bank reference rates)
//   relay_b — open.er-api.com
// Every interval each relay fetches its rate, signs the exact payload
// oracle_guard verifies, and the keeper account submits it on-chain.
//
// If a provider is down the relay re-signs its last good quote with the
// ORIGINAL observation time, so the guard sees it age and fails closed with
// StalePrice instead of trusting an old number as new.
//
// Demo controls (ENABLE_DEMO_CONTROLS=true only, always flagged `simulated`):
//   spike — both relays sign PHP 95.00 to show the max-jump guard blocking it
//   stale — relays stop submitting so the feed ages past max staleness
//   fixed — both relays sign one chosen rate (e.g. PHP 64.55 to show a target
//           being hit on demand); the rate is stored in demo_fx_rate
//   live  — back to real quotes

import { createHash } from "node:crypto";
import { Address, Keypair } from "@stellar/stellar-sdk";
import { ChainError, invoke, query } from "./chain.js";
import { config, contractsConfigured } from "./config.js";
import { db, getSetting, nowSeconds, setSetting } from "./db.js";
import { loadKeypair } from "./signers.js";

export const RATE_SCALE = 10_000_000n;
const RELAY_DOMAIN = new TextEncoder().encode("RATEJAR-FX-V1");
const SPIKE_RATE = 950_000_000n; // PHP 95.00

export type RelayId = "relay_a" | "relay_b";
export type DemoMode = "live" | "spike" | "stale" | "fixed";

interface Provider {
  name: string;
  url: string;
  pick: (json: unknown) => number | undefined;
}

const PROVIDERS: Record<RelayId, Provider> = {
  relay_a: {
    name: "frankfurter.app (ECB reference)",
    url: "https://api.frankfurter.app/latest?from=USD&to=PHP",
    pick: (json) => (json as { rates?: { PHP?: number } }).rates?.PHP,
  },
  relay_b: {
    name: "open.er-api.com",
    url: "https://open.er-api.com/v6/latest/USD",
    pick: (json) => (json as { rates?: { PHP?: number } }).rates?.PHP,
  },
};

export interface Quote {
  source: RelayId;
  provider: string;
  rate: bigint;
  observedAt: number;
  simulated: boolean;
  /** True when the provider was unreachable and the last good quote is reused. */
  cached: boolean;
}

export interface RelaySubmission {
  source: RelayId;
  rate: string;
  timestamp: number;
  txHash?: string;
  url?: string;
  error?: string;
  simulated: boolean;
}

function relayKey(source: RelayId): Keypair {
  return loadKeypair(source === "relay_a" ? config.identities.relayA : config.identities.relayB);
}

export function demoMode(): DemoMode {
  const mode = getSetting("demo_fx_mode");
  return mode === "spike" || mode === "stale" || mode === "fixed" ? mode : "live";
}

/** The rate both relays sign in "fixed" mode. */
export function fixedRate(): bigint | null {
  const value = getSetting("demo_fx_rate");
  return value && /^\d+$/.test(value) ? BigInt(value) : null;
}

export function setFixedRate(rate: bigint): void {
  if (!config.enableDemoControls) throw new Error("Demo controls are disabled");
  setSetting("demo_fx_rate", rate.toString());
  setSetting("demo_fx_mode", "fixed");
}

export function setDemoMode(mode: DemoMode): void {
  if (!config.enableDemoControls) throw new Error("Demo controls are disabled");
  setSetting("demo_fx_mode", mode);
}

/** Decimal PHP rate -> fixed point, rounded to 7 decimals. */
export function toScaled(rate: number): bigint {
  return BigInt(Math.round(rate * Number(RATE_SCALE)));
}

export function formatRate(rate: bigint): string {
  const whole = rate / RATE_SCALE;
  const frac = (rate % RATE_SCALE).toString().padStart(7, "0");
  return `${whole}.${frac}`;
}

async function fetchLive(source: RelayId): Promise<Quote> {
  const provider = PROVIDERS[source];
  try {
    const res = await fetch(provider.url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const rate = Number(provider.pick(await res.json()));
    if (!Number.isFinite(rate) || rate <= 0) throw new Error("no PHP rate in response");
    const quote: Quote = {
      source,
      provider: provider.name,
      rate: toScaled(rate),
      observedAt: nowSeconds(),
      simulated: false,
      cached: false,
    };
    db.prepare(
      "INSERT INTO fx_quotes (source, provider, rate, observed_at, simulated) VALUES (?, ?, ?, ?, 0)",
    ).run(source, provider.name, quote.rate.toString(), quote.observedAt);
    return quote;
  } catch (error) {
    const last = db
      .prepare(
        "SELECT rate, observed_at FROM fx_quotes WHERE source = ? AND simulated = 0 ORDER BY id DESC LIMIT 1",
      )
      .get(source) as { rate: string; observed_at: number } | undefined;
    if (!last) throw new Error(`${provider.name} unavailable and no cached quote: ${String(error)}`);
    return {
      source,
      provider: provider.name,
      rate: BigInt(last.rate),
      observedAt: last.observed_at,
      simulated: false,
      cached: true,
    };
  }
}

/** The quote each relay would sign right now (null in stale mode). */
export async function currentQuote(source: RelayId): Promise<Quote | null> {
  const mode = demoMode();
  if (mode === "stale") return null;
  if (mode === "fixed") {
    const rate = fixedRate();
    if (rate !== null) {
      return { source, provider: "demo target rate (simulated)", rate, observedAt: nowSeconds(), simulated: true, cached: false };
    }
  }
  if (mode === "spike") {
    return {
      source,
      provider: "demo spike (simulated)",
      rate: SPIKE_RATE,
      observedAt: nowSeconds(),
      simulated: true,
      cached: false,
    };
  }
  return fetchLive(source);
}

// ----- Signing ---------------------------------------------------------------

function networkId(): Buffer {
  return createHash("sha256").update(config.networkPassphrase).digest();
}

function addressXdr(contractId: string): Buffer {
  const scVal = new Address(contractId).toScVal() as unknown as {
    toXDR?: () => Buffer;
    toXdr?: () => Uint8Array;
  };
  const bytes = scVal.toXDR ? scVal.toXDR() : scVal.toXdr!();
  return Buffer.from(bytes);
}

function i128BigEndian(value: bigint): Buffer {
  const out = Buffer.alloc(16);
  out.writeBigInt64BE(value >> 64n, 0);
  out.writeBigUInt64BE(value & 0xffff_ffff_ffff_ffffn, 8);
  return out;
}

/**
 * Byte-for-byte the message oracle_guard verifies:
 * "RATEJAR-FX-V1" ‖ network_id ‖ guard_address XDR ‖ rate i128 BE ‖ timestamp u64 BE
 */
export function relayPayload(guardId: string, rate: bigint, timestamp: number): Buffer {
  const ts = Buffer.alloc(8);
  ts.writeBigUInt64BE(BigInt(timestamp));
  return Buffer.concat([RELAY_DOMAIN, networkId(), addressXdr(guardId), i128BigEndian(rate), ts]);
}

let payloadVerified = false;

/** Checks the local payload builder against the deployed contract once. */
export async function verifyPayloadFormat(): Promise<void> {
  if (payloadVerified) return;
  const guardId = config.contracts.oracleGuard;
  const rate = 641_520_200n;
  const timestamp = 1_800_000_000;
  const onChain = await query<Uint8Array>(guardId, "relay_payload", {
    rate,
    timestamp: BigInt(timestamp),
  });
  const local = relayPayload(guardId, rate, timestamp);
  if (!Buffer.from(onChain).equals(local)) {
    throw new Error("Relay payload format does not match oracle_guard.relay_payload");
  }
  payloadVerified = true;
}

// ----- Submission ------------------------------------------------------------

const lastSubmitted: Partial<Record<RelayId, number>> = {};

/** Signs and submits one quote (exported for the smoke test). */
export async function submitQuote(quote: Quote): Promise<RelaySubmission> {
  const guardId = config.contracts.oracleGuard;
  const key = relayKey(quote.source);
  const keeper = loadKeypair(config.identities.keeper);
  // The guard rejects timestamps that are not strictly newer (replay guard).
  const previous = lastSubmitted[quote.source] ?? 0;
  if (quote.observedAt <= previous) {
    return {
      source: quote.source,
      rate: quote.rate.toString(),
      timestamp: quote.observedAt,
      error: quote.cached ? "provider down; cached quote already submitted" : "no newer quote",
      simulated: quote.simulated,
    };
  }

  const payload = relayPayload(guardId, quote.rate, quote.observedAt);
  const signature = key.sign(payload);
  const record: RelaySubmission = {
    source: quote.source,
    rate: quote.rate.toString(),
    timestamp: quote.observedAt,
    simulated: quote.simulated,
  };
  try {
    const res = await invoke(
      guardId,
      "submit_relay_price",
      {
        pubkey: key.rawPublicKey(),
        rate: quote.rate,
        timestamp: BigInt(quote.observedAt),
        signature,
      },
      keeper,
    );
    lastSubmitted[quote.source] = quote.observedAt;
    record.txHash = res.hash;
    record.url = res.url;
  } catch (error) {
    record.error = error instanceof ChainError ? error.message : String(error);
    if (error instanceof ChainError && error.decoded.name === "RelayReplay") {
      lastSubmitted[quote.source] = quote.observedAt;
    }
  }
  db.prepare(
    `INSERT INTO relay_submissions (source, rate, timestamp, tx_hash, error, simulated, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    record.source,
    record.rate,
    record.timestamp,
    record.txHash ?? null,
    record.error ?? null,
    record.simulated ? 1 : 0,
    nowSeconds(),
  );
  return record;
}

/** One relay cycle: fetch (or simulate), sign and submit both relays. */
export async function runRelayCycle(): Promise<RelaySubmission[]> {
  if (!contractsConfigured()) return [];
  await verifyPayloadFormat();
  const results: RelaySubmission[] = [];
  for (const source of ["relay_a", "relay_b"] as const) {
    let quote: Quote | null;
    try {
      quote = await currentQuote(source);
    } catch (error) {
      results.push({ source, rate: "0", timestamp: 0, error: String(error), simulated: false });
      continue;
    }
    if (!quote) {
      results.push({
        source,
        rate: "0",
        timestamp: 0,
        error: "demo stale mode: submission paused (simulated)",
        simulated: true,
      });
      continue;
    }
    results.push(await submitQuote(quote));
  }
  return results;
}

/** Off-chain median of the two relays' latest real quotes, for the UI. */
export function latestQuotes(): Quote[] {
  const rows = db
    .prepare(
      `SELECT q.source, q.provider, q.rate, q.observed_at, q.simulated FROM fx_quotes q
       JOIN (SELECT source, MAX(id) AS id FROM fx_quotes GROUP BY source) m ON m.id = q.id`,
    )
    .all() as { source: RelayId; provider: string; rate: string; observed_at: number; simulated: number }[];
  return rows.map((r) => ({
    source: r.source,
    provider: r.provider,
    rate: BigInt(r.rate),
    observedAt: r.observed_at,
    simulated: r.simulated === 1,
    cached: false,
  }));
}

export function quoteHistory(sinceSeconds: number): { source: string; rate: string; observedAt: number }[] {
  return (
    db
      .prepare(
        "SELECT source, rate, observed_at FROM fx_quotes WHERE observed_at >= ? AND simulated = 0 ORDER BY observed_at",
      )
      .all(sinceSeconds) as { source: string; rate: string; observed_at: number }[]
  ).map((r) => ({ source: r.source, rate: r.rate, observedAt: r.observed_at }));
}
