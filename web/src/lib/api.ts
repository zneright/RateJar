// Typed client for the RateJar API (server/). Same origin: Vite proxies /api.

import { authHeader } from "./account";

/** The household vault the app is showing; null = the shared demo vault. */
let currentVault: string | null = null;
export function setApiVault(vaultId: string | null): void {
  currentVault = vaultId;
}
export function apiVault(): string | null {
  return currentVault;
}

/** "vault=C..." for the given vault; undefined means the current one, "" the demo vault. */
function vaultParam(vault?: string | null): string {
  const id = vault === undefined ? currentVault : vault;
  return id ? `vault=${id}` : "";
}

const withQuery = (path: string, ...parts: string[]) => {
  const q = parts.filter(Boolean).join("&");
  return q ? `${path}${path.includes("?") ? "&" : "?"}${q}` : path;
};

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
  /** Pesos the jars got at settlement (null on vaults from before peso jars). */
  pesoAmount: string | null;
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
  /** pesoToken: jars hold pesos (TPHP); null on a vault from before peso jars (jars hold USDC). */
  vault: { id: string; owner: string; token: string; pesoToken: string | null; frozen: boolean; receiptRecorder: string };
  cosigners: string[];
  jars: Jar[];
  orders: Order[];
  overrides: OverrideRequest[];
  lastAccepted: { rate: string; timestamp: number; sourcesUsed: number } | null;
  /** CAP-87 post-quantum lock; vaults deployed before it can't have one. */
  pqLock: { supported: boolean; guardian: string | null };
  /** Tokens sent to the vault by a plain transfer, in no jar; null on older vaults. */
  unassigned?: { pesos: string; usdc: string } | null;
}

export interface AppConfig {
  network: string;
  rpcUrl: string;
  networkPassphrase: string;
  explorerBase: string;
  tokenMode: "circle" | "test";
  tokenAsset: string | null;
  /** TPHP test peso token, "CODE:ISSUER"; G... accounts trust it to claim from jars. */
  pesoAsset: string | null;
  /** G... account of the simulated cash-out partner (the FX keeper); null on older servers. */
  cashOutPartner?: string | null;
  householdsEnabled: boolean;
  /** Families one sender may keep in their vault (they share its 8 jars). */
  maxFamilies?: number;
  demoControls: boolean;
  contracts: {
    oracleGuard: { id: string; url: string } | null;
    vault: { id: string; url: string } | null;
    token: { id: string; url: string } | null;
    pesoToken: { id: string; url: string } | null;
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
  vault_id?: string | null;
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

export type MemberRole = "ofw" | "family" | "cosigner";

export interface Account {
  address: string;
  kind: "local" | "passkey";
  name: string;
  created_at: number;
}

export interface Household {
  vaultId: string;
  name: string;
  owner: string;
  ownerName: string | null;
  role: MemberRole;
  createdAt: number;
  /** A family is a named group of jars inside the owner's one vault. */
  familyId: number;
  jarIds: number[];
  /** Jars not filed under any family show in the vault's first family. */
  isDefault: boolean;
  assignedJarIds: number[];
  familyCount: number;
}

export interface Member {
  address: string;
  role: MemberRole;
  /** null: the owner or a co-signer, who cover every family. */
  familyId: number | null;
  joinedAt: number;
  name: string;
  kind: string;
}

export interface SigningRequest {
  id: string;
  vaultId: string;
  method: string;
  summary: string;
  entries: { address: string; xdr: string; signed: boolean }[];
  validUntil: number;
  createdBy: string;
  createdAt: number;
  status: string;
  txHash: string | null;
  url: string | null;
  error: string | null;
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

const WAKING_UP = "The RateJar server is waking up. Give it a few seconds, then try again.";

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers: { ...authHeader(), ...(init.headers as Record<string, string> | undefined) } });
  } catch {
    throw new ApiError("Can't reach RateJar. Check your connection and try again.", 0);
  }
  const text = await res.text();
  let body: Record<string, unknown> = {};
  try {
    if (text) body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    // A gateway answers with an HTML page while the free-tier server wakes up.
    throw new ApiError(WAKING_UP, res.status);
  }
  if (!res.ok) {
    const gateway = !body.error && res.status >= 502 && res.status <= 504;
    throw new ApiError(gateway ? WAKING_UP : String(body.error ?? res.statusText), res.status, body.decoded as DecodedError | undefined);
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
  state: (fresh = false, vault?: string | null) => request<VaultState>(withQuery("/api/state", fresh ? "fresh=1" : "", vaultParam(vault))),
  fxCurrent: () => request<FxCurrent>("/api/fx/current"),
  fxHistory: (hours = 24) =>
    request<{ points: { source: string; rate: string; observedAt: number }[] }>(`/api/fx/history?hours=${hours}`),

  attest: (input: { partnerId: string; senderHash: string; recipientHash: string; amountUsdc: string }) =>
    request<{ hash: string; signer: string }>("/api/attestations", json(input)),

  receipts: (filter: { jarId?: number; category?: Category } = {}, vault?: string | null) => {
    const q = new URLSearchParams();
    if (filter.jarId) q.set("jarId", String(filter.jarId));
    if (filter.category) q.set("category", filter.category);
    return request<{ receipts: ReceiptMeta[] }>(withQuery(`/api/receipts?${q}`, vaultParam(vault)));
  },
  uploadReceipt: (
    bytes: Uint8Array,
    sha256: string,
    meta: { jarId: number; category: Category; amountHint: string; replacesHash?: string },
    vault?: string | null,
  ) => {
    const q = new URLSearchParams({
      jarId: String(meta.jarId),
      category: meta.category,
      amountHint: meta.amountHint,
      role: "Family",
    });
    if (meta.replacesHash) q.set("replacesHash", meta.replacesHash);
    return request<ReceiptMeta>(withQuery(`/api/receipts?${q}`, vaultParam(vault)), binary(bytes, sha256));
  },
  receiptBlob: async (hash: string): Promise<Uint8Array> => {
    const res = await fetch(`/api/receipts/${hash}/blob`, { cache: "no-store" });
    if (!res.ok) throw new ApiError("Ciphertext not found or shredded", res.status);
    return new Uint8Array(await res.arrayBuffer());
  },
  markOnchain: (hash: string, txHash: string) =>
    request<ReceiptMeta>(`/api/receipts/${hash}/onchain`, { ...json({ txHash }), method: "PATCH" }),
  shredReceipt: (hash: string) => request<{ shredded: boolean }>(`/api/receipts/${hash}`, { method: "DELETE" }),
  onchainReceipt: (hash: string, vault?: string | null) =>
    request<{ record: OnchainReceipt | null }>(withQuery(`/api/chain/receipt/${hash}`, vaultParam(vault))),

  createMerchantLink: (jarId: number, category: Category, ttlMinutes: number) =>
    request<{ token: string; path: string; expiresAt: number; jarId: number; category: Category }>(
      withQuery("/api/merchant/links", vaultParam()),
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

  triggerOrder: (orderId: number, vault?: string | null) =>
    request<{ hash: string; url: string; outcome: string | null }>(withQuery(`/api/orders/${orderId}/trigger`, vaultParam(vault)), {
      method: "POST",
    }),

  // ----- Accounts, households, user-signed calls -----
  authChallenge: (address: string) =>
    request<{ kind: "local" | "passkey"; message?: string; entry?: string; validUntil?: number }>("/api/auth/challenge", json({ address })),
  authVerify: (address: string, proof: string) =>
    request<{ token: string; expiresAt: number; address: string; kind: string; account: Account }>("/api/auth/verify", json({ address, proof })),
  logout: () => request<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),
  me: () => request<{ account: Account; households: Household[]; balance: string | null; pesoBalance: string | null }>("/api/me"),
  setName: (name: string) => request<{ account: Account }>("/api/me", { ...json({ name }), method: "PATCH" }),
  /** Testnet top-up: mints test dollars (simulated "Add money"). */
  fund: (amount = 100) =>
    request<{ friendbot: boolean; needsTrustline?: boolean; asset?: string; assets?: string[]; minted?: string; hash?: string; url?: string }>(
      "/api/fund",
      json({ amount }),
    ),
  /** First family deploys the owner's vault; later ones are added inside it. */
  createHousehold: (name: string) =>
    request<{ vaultId: string; familyId: number; name: string; deployTx: string | null; deployUrl: string | null }>("/api/households", json({ name })),
  createFamily: (vaultId: string, name: string) =>
    request<{ vaultId: string; familyId: number; name: string }>(`/api/households/${vaultId}/families`, json({ name })),
  assignJar: (vaultId: string, familyId: number, jarId: number) =>
    request<{ vaultId: string; familyId: number; jarId: number }>(`/api/households/${vaultId}/families/${familyId}/jars`, json({ jarId })),
  members: (vaultId: string, familyId?: number) =>
    request<{ members: Member[] }>(`/api/households/${vaultId}/members${familyId === undefined ? "" : `?family=${familyId}`}`),
  createInvite: (vaultId: string, role: "family" | "cosigner", familyId?: number) =>
    request<{ token: string; path: string; role: string; expiresAt: number }>(`/api/households/${vaultId}/invites`, json({ role, familyId })),
  invite: (token: string) =>
    request<{ householdName: string; ownerName: string | null; role: MemberRole; state: "open" | "used" | "expired"; expiresAt: number }>(
      `/api/invites/${encodeURIComponent(token)}`,
    ),
  acceptInvite: (token: string) => request<{ household: Household }>(`/api/invites/${encodeURIComponent(token)}/accept`, { method: "POST" }),
  txPrepare: (vaultId: string, method: string, args: Record<string, unknown>) =>
    request<SigningRequest | (TxResult & { submitted: true })>("/api/tx", json({ vault: vaultId, method, args })),
  txSign: (id: string, entry: string, as?: string) =>
    request<{ request: SigningRequest; result?: TxResult }>(`/api/tx/${id}/signatures`, json({ entry, as })),
  pqGuardian: (vaultId: string, publicKey: string) =>
    request<{ guardian: string; keyHash: string; hash: string; url: string }>("/api/pq/guardian", json({ vault: vaultId, publicKey })),
  /** My finished cash-outs, newest first. */
  cashOuts: () => request<{ cashOuts: { summary: string; hash: string; url: string; createdAt: number }[] }>("/api/cash-outs"),
  txPending: (vaultId: string) => request<{ requests: SigningRequest[] }>(withQuery("/api/tx/pending", vaultParam(vaultId))),

  demoRoles: () =>
    request<{ roles: { owner: string | null; family: string | null; cosignerA: string | null; cosignerB: string | null } }>(
      "/api/demo/roles",
    ),
  /** Claimed pesos the shared demo family member still holds. */
  demoWallet: () => request<{ pesoBalance: string | null }>("/api/demo/wallet"),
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
