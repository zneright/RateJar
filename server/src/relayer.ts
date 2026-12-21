// Same-origin pass-through to the passkey kit's fee relayer.
//
// smart-account-kit submits passkey-wallet transactions (deploys, signed
// calls) to SDF's relayer proxy, which fronts OpenZeppelin Relayer Channels
// and pays the fee. That proxy only answers browsers from origins it allows,
// so the hosted app's calls fail CORS. The browser posts here instead and the
// server forwards the same request body unchanged. RateJar adds no signature,
// holds no key, and can't alter what the passkey signed.

import { config } from "./config.js";

const UPSTREAM = config.relayerUpstream;
const MAX_BODY = 64 * 1024;
const WINDOW_MS = 10 * 60_000;
const MAX_PER_WINDOW = 30;

const hits = new Map<string, number[]>();

export class RelayerError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function allow(client: string): boolean {
  const now = Date.now();
  const recent = (hits.get(client) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_PER_WINDOW) {
    hits.set(client, recent);
    return false;
  }
  recent.push(now);
  hits.set(client, recent);
  if (hits.size > 5_000) hits.clear(); // bounded memory; worst case resets limits
  return true;
}

/** Keeps only the fields the relayer accepts: `{ xdr }` or `{ func, auth }`. */
function sanitize(body: unknown): string {
  const b = (body ?? {}) as Record<string, unknown>;
  let clean: Record<string, unknown>;
  if (typeof b.xdr === "string") clean = { xdr: b.xdr };
  else if (typeof b.func === "string" && Array.isArray(b.auth) && b.auth.every((a) => typeof a === "string")) clean = { func: b.func, auth: b.auth };
  else throw new RelayerError("Request must include 'xdr' OR ('func' and 'auth')", 400);
  const text = JSON.stringify(clean);
  if (text.length > MAX_BODY) throw new RelayerError("Request too large", 413);
  return text;
}

export async function forwardToRelayer(client: string, body: unknown): Promise<{ status: number; json: unknown }> {
  if (!allow(client)) throw new RelayerError("Too many passkey transactions from this connection; try again in a few minutes", 429);
  const res = await fetch(UPSTREAM, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Client-Name": "ratejar-server" },
    body: sanitize(body),
    signal: AbortSignal.timeout(60_000),
  });
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    json = { success: false, error: `Relayer answered ${res.status}` };
  }
  return { status: res.status, json };
}
