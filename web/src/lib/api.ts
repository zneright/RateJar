// Typed client for the RateJar API (server/). Same origin: Vite proxies /api.

export interface Jar {
  id: number;
  kind: string;
  tier: "Locked" | "Everyday" | "Emergency";
  recipient: string;
  balance: string;
  fastLaneCap: string;
  fastLaneUsed: string;
  fastLaneWindowStart: number;
  address: string;
}

export interface Order {
  id: number;
  owner: string;
  amount: string;
  targetRate: string;
  partnerSpreadBps: number;
  minEffectiveRate: string;
  splits: { jarId: number; bps: number }[];
  deadlineTs: number;
  fallback: "SendAtCurrent" | "Refund";
  attestationHash: string | null;
  status: "Pending" | "Settled" | "Refunded" | "Cancelled";
  createdTs: number;
  settledRate: string;
  effectiveRate: string;
}

export interface OverrideRequest {
  id: number;
  requester: string;
  sourceJarId: number;
  targetJarId: number;
  amount: string;
  noteHash: string | null;
  billReceiptHash: string | null;
  status: "Pending" | "Approved" | "Declined" | "Expired";
  createdTs: number;
  expiresTs: number;
}

export interface VaultState {
  fetchedAt: number;
  vault: { id: string; owner: string; token: string; frozen: boolean; receiptRecorder: string };
  cosigners: string[];
  jars: Jar[];
  orders: Order[];
  overrides: OverrideRequest[];
  lastAccepted: { rate: string; timestamp: number; sourcesUsed: number } | null;
}

export interface AppConfig {
  network: string;
  rpcUrl: string;
  networkPassphrase: string;
  explorerBase: string;
  tokenMode: "circle" | "test";
  demoControls: boolean;
  contracts: {
    oracleGuard: { id: string; url: string } | null;
    vault: { id: string; url: string } | null;
    token: { id: string; url: string } | null;
  };
}

export interface RelayQuote {
  source: "relay_a" | "relay_b";
  provider: string;
  rate: string;
  display: string;
  observedAt: number;
  simulated: boolean;
}

export interface FxCurrent {
  demoMode: "live" | "spike" | "stale" | "fixed";
  relays: RelayQuote[];
  offChainMedian: { rate: string; display: string } | null;
  onChainLastAccepted: { rate: string; timestamp: string; sources_used: number } | null;
  reflector: { contractId: string; phpListed: boolean };
}

export type Category = "GROCERIES" | "TUITION" | "UTILITIES" | "MEDICAL" | "OTHER";

export interface ReceiptMeta {
  hash: string;
  jar_id: number;
  category: Category;
  role: "Family" | "Merchant";
  amount_hint: string;
  replaces_hash: string | null;
  size: number;
  created_at: number;
  onchain_tx: string | null;
  shredded_at: number | null;
  tampered_offset: number | null;
}

export interface OnchainReceipt {
  hash: string;
  jarId: number;
  amountHint: string;
  category: string;
  role: string;
  replacesHash: string | null;
  supersededBy: string | null;
  recordedTs: number;
}

export interface TxResult {
  hash: string;
  url: string;
  demoSigner?: boolean;
  result?: unknown;
}

export interface DecodedError {
  name: string;
  code?: number;
  source: string;
  message: string;
}

/** An API failure carrying the decoded on-chain error when there is one. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly decoded?: DecodedError,
  ) {
    super(message);
  }

  /** "OracleJumpTooHigh (#109)" when a contract error was decoded. */
  get label(): string | undefined {
    if (!this.decoded) return undefined;
    return this.decoded.code === undefined ? this.decoded.name : `${this.decoded.name} (#${this.decoded.code})`;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, init);
  const text = await res.text();
  const body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  if (!res.ok) {
    throw new ApiError(String(body.error ?? res.statusText), res.status, body.decoded as DecodedError | undefined);
  }
  return body as T;
}

const json = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

function binary(bytes: Uint8Array, sha256: string, method = "POST"): RequestInit {
  return {
    method,
    headers: { "content-type": "application/octet-stream", "x-receipt-sha256": sha256 },
    body: bytes as BodyInit,
  };
}

export type DemoRole = "owner" | "family" | "cosigner";

export const api = {
  health: () => request<{ ok: boolean; demoControls: boolean; demoFxMode: string; contractsConfigured: boolean }>("/api/health"),
  config: () => request<AppConfig>("/api/config"),
  state: (fresh = false) => request<VaultState>(`/api/state${fresh ? "?fresh=1" : ""}`),
  fxCurrent: () => request<FxCurrent>("/api/fx/current"),
  fxHistory: (hours = 24) =>
    request<{ points: { source: string; rate: string; observedAt: number }[] }>(`/api/fx/history?hours=${hours}`),

  attest: (input: { partnerId: string; senderHash: string; recipientHash: string; amountUsdc: string }) =>
    request<{ hash: string; signer: string }>("/api/attestations", json(input)),

  receipts: (filter: { jarId?: number; category?: Category } = {}) => {
    const q = new URLSearchParams();
    if (filter.jarId) q.set("jarId", String(filter.jarId));
    if (filter.category) q.set("category", filter.category);
    return request<{ receipts: ReceiptMeta[] }>(`/api/receipts?${q}`);
  },
  uploadReceipt: (
    bytes: Uint8Array,
    sha256: string,
    meta: { jarId: number; category: Category; amountHint: string; replacesHash?: string },
  ) => {
    const q = new URLSearchParams({
      jarId: String(meta.jarId),
      category: meta.category,
      amountHint: meta.amountHint,
      role: "Family",
    });
    if (meta.replacesHash) q.set("replacesHash", meta.replacesHash);
    return request<ReceiptMeta>(`/api/receipts?${q}`, binary(bytes, sha256));
  },
  receiptBlob: async (hash: string): Promise<Uint8Array> => {
    const res = await fetch(`/api/receipts/${hash}/blob`, { cache: "no-store" });
    if (!res.ok) throw new ApiError("Ciphertext not found or shredded", res.status);
    return new Uint8Array(await res.arrayBuffer());
  },
  markOnchain: (hash: string, txHash: string) =>
    request<ReceiptMeta>(`/api/receipts/${hash}/onchain`, { ...json({ txHash }), method: "PATCH" }),
  shredReceipt: (hash: string) => request<{ shredded: boolean }>(`/api/receipts/${hash}`, { method: "DELETE" }),
  onchainReceipt: (hash: string) => request<{ record: OnchainReceipt | null }>(`/api/chain/receipt/${hash}`),

  createMerchantLink: (jarId: number, category: Category, ttlMinutes: number) =>
    request<{ token: string; path: string; expiresAt: number; jarId: number; category: Category }>(
      "/api/merchant/links",
      json({ jarId, category, ttlMinutes }),
    ),
  merchantLink: (token: string) =>
    request<{ category: Category; expiresAt: number; state: "open" | "used" | "expired"; receiptHash: string | null }>(
      `/api/merchant/links/${encodeURIComponent(token)}`,
    ),
  merchantUpload: (token: string, bytes: Uint8Array, sha256: string, amountHint: string) =>
    request<{ hash: string; txHash: string | null; txUrl: string | null }>(
      `/api/merchant/upload/${encodeURIComponent(token)}?amountHint=${amountHint}`,
      binary(bytes, sha256),
    ),

  putNote: (bytes: Uint8Array, sha256: string) => request<{ hash: string }>("/api/notes", binary(bytes, sha256)),
  getNote: async (hash: string): Promise<Uint8Array> => {
    const res = await fetch(`/api/notes/${hash}`, { cache: "no-store" });
    if (!res.ok) throw new ApiError("Note not found", res.status);
    return new Uint8Array(await res.arrayBuffer());
  },

  triggerOrder: (orderId: number) =>
    request<{ hash: string; url: string; outcome: string | null }>(`/api/orders/${orderId}/trigger`, { method: "POST" }),

  demoRoles: () =>
    request<{ roles: { owner: string | null; family: string | null; cosignerA: string | null; cosignerB: string | null } }>(
      "/api/demo/roles",
    ),
  demoAct: (role: DemoRole, method: string, args: Record<string, unknown>) =>
    request<TxResult & { demoSigner: true }>("/api/demo/act", json({ role, method, args })),
  demoFx: (mode: "spike" | "stale" | "restore") => request<{ fxMode: string }>(`/api/demo/fx/${mode}`, { method: "POST" }),
  /** Both relays sign this rate (simulated) and submit it on-chain. */
  demoFixedRate: (rate: string) =>
    request<{ fxMode: string; relay: { source: string; txHash?: string; url?: string; error?: string }[] }>("/api/demo/fx/fixed", json({ rate })),
  demoTamper: (hash: string) =>
    request<{ simulated: true; tampered: boolean }>(`/api/demo/receipts/${hash}/tamper`, { method: "POST" }),
};

export function errorText(error: unknown): string {
  if (error instanceof ApiError) return error.label ? `${error.label} — ${error.decoded!.message}` : error.message;
  return error instanceof Error ? error.message : String(error);
}
