// Public Testnet RPC sheds load with "preflight queue full; retry later"
// (JSON-RPC -32004) or HTTP 429/503. Every Stellar SDK call goes through the
// global fetch, so retrying here, with backoff, covers simulations, reads and
// submissions alike. Re-sending a signed transaction is safe: same hash, and
// the network applies it at most once.

import { config } from "./config.js";

const BUSY_HTTP = new Set([429, 502, 503, 504]);
const DELAYS_MS = [400, 1_000, 2_500, 5_000];

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function isRpcRequest(input: Parameters<typeof fetch>[0]): boolean {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  return url.replace(/\/+$/, "") === config.rpcUrl.replace(/\/+$/, "");
}

/** True when the RPC answered "busy, try again" rather than a real result or error. */
function busyBody(text: string): boolean {
  try {
    const body = JSON.parse(text) as { error?: { code?: number; message?: string } };
    return body.error?.code === -32004 || /retry later/i.test(body.error?.message ?? "");
  } catch {
    return false;
  }
}

export function installRpcRetry(): void {
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (!isRpcRequest(input)) return original(input, init);
    for (let attempt = 0; ; attempt++) {
      const wait = DELAYS_MS[attempt];
      const last = wait === undefined;
      let response: Response;
      try {
        response = await original(input, init);
      } catch (error) {
        if (last) throw error;
        await sleep(wait ?? 0);
        continue;
      }
      if (last) return response;
      if (BUSY_HTTP.has(response.status)) {
        await sleep(wait ?? 0);
        continue;
      }
      const text = await response.text();
      if (busyBody(text)) {
        await sleep(wait ?? 0);
        continue;
      }
      return new Response(text, { status: response.status, statusText: response.statusText, headers: response.headers });
    }
  };
}
