// Encrypted receipt handling.
//
// The browser encrypts each file with AES-256-GCM under a per-jar (or
// per-merchant-link) key and uploads only ciphertext. The server stores the
// ciphertext, records its SHA-256 and non-personal metadata, and serves the
// bytes back so any viewer can recompute the hash and compare it with the
// on-chain record ("Verified On-Chain" vs "Hash Mismatch — Altered File").

import { createHash } from "node:crypto";
import { config } from "./config.js";
import { db, nowSeconds } from "./db.js";
import { blobs } from "./storage.js";

export const CATEGORIES = ["GROCERIES", "TUITION", "UTILITIES", "MEDICAL", "OTHER"] as const;
export type Category = (typeof CATEGORIES)[number];
export type Role = "Family" | "Merchant";

/** API category -> on-chain ReceiptCategory variant. */
export const CATEGORY_TO_CHAIN: Record<Category, string> = {
  GROCERIES: "Groceries",
  TUITION: "Tuition",
  UTILITIES: "Utilities",
  MEDICAL: "Medical",
  OTHER: "Other",
};

export class ReceiptError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export interface ReceiptRow {
  hash: string;
  vault_id: string | null;
  jar_id: number;
  category: Category;
  role: Role;
  amount_hint: string;
  replaces_hash: string | null;
  size: number;
  created_at: number;
  onchain_tx: string | null;
  shredded_at: number | null;
  tampered_offset: number | null;
}

export function sha256Hex(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

export function isCategory(value: unknown): value is Category {
  return typeof value === "string" && (CATEGORIES as readonly string[]).includes(value);
}

export interface StoreInput {
  ciphertext: Uint8Array;
  /** Household vault; the demo vault when omitted. */
  vaultId?: string;
  jarId: number;
  category: Category;
  role: Role;
  amountHint: string;
  replacesHash?: string;
  /** Optional hash the client computed; must match the received bytes. */
  declaredHash?: string;
}

export async function storeReceipt(input: StoreInput): Promise<ReceiptRow> {
  const { ciphertext } = input;
  // AES-GCM output is at least IV (12) + tag (16) bytes.
  if (ciphertext.length < 28) throw new ReceiptError("Body must be AES-256-GCM ciphertext");
  if (ciphertext.length > config.maxBlobBytes) throw new ReceiptError("Receipt too large", 413);
  if (!Number.isInteger(input.jarId) || input.jarId < 1) throw new ReceiptError("Invalid jar id");
  if (!/^\d+$/.test(input.amountHint)) throw new ReceiptError("amountHint must be an integer (token units)");
  if (input.replacesHash && !/^[0-9a-f]{64}$/.test(input.replacesHash)) {
    throw new ReceiptError("replacesHash must be a SHA-256 hex digest");
  }

  const hash = sha256Hex(ciphertext);
  if (input.declaredHash && input.declaredHash !== hash) {
    throw new ReceiptError("Uploaded bytes do not match the declared SHA-256", 422);
  }
  if (db.prepare("SELECT 1 FROM receipts WHERE hash = ?").get(hash)) {
    throw new ReceiptError("This receipt is already stored", 409);
  }

  await blobs.put(hash, ciphertext);
  db.prepare(
    `INSERT INTO receipts (hash, vault_id, jar_id, category, role, amount_hint, replaces_hash, size, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    hash,
    input.vaultId ?? config.contracts.vault,
    input.jarId,
    input.category,
    input.role,
    input.amountHint,
    input.replacesHash ?? null,
    ciphertext.length,
    nowSeconds(),
  );
  return getReceipt(hash)!;
}

export function getReceipt(hash: string): ReceiptRow | undefined {
  return db.prepare("SELECT * FROM receipts WHERE hash = ?").get(hash) as ReceiptRow | undefined;
}

export function listReceipts(filter: { vaultId?: string; jarId?: number; category?: Category }): ReceiptRow[] {
  const clauses: string[] = [];
  const params: (string | number)[] = [];
  const vaultId = filter.vaultId ?? config.contracts.vault;
  // Rows stored before Phase 7 have no vault and belong to the demo vault.
  if (vaultId === config.contracts.vault) {
    clauses.push("(vault_id = ? OR vault_id IS NULL)");
  } else {
    clauses.push("vault_id = ?");
  }
  params.push(vaultId);
  if (filter.jarId !== undefined) {
    clauses.push("jar_id = ?");
    params.push(filter.jarId);
  }
  if (filter.category) {
    clauses.push("category = ?");
    params.push(filter.category);
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  return db.prepare(`SELECT * FROM receipts ${where} ORDER BY created_at DESC`).all(...params) as ReceiptRow[];
}

export function setOnchainTx(hash: string, txHash: string): void {
  db.prepare("UPDATE receipts SET onchain_tx = ? WHERE hash = ?").run(txHash, hash);
}

export async function readCiphertext(hash: string): Promise<Uint8Array | null> {
  const row = getReceipt(hash);
  if (!row || row.shredded_at) return null;
  return blobs.get(hash);
}

/**
 * Crypto-shred: the decisive step happens in the browser, which destroys the
 * key; without it the ciphertext is unreadable. The server also deletes the
 * ciphertext. The on-chain hash stays, as an append-only audit trail that
 * reveals nothing about the contents.
 */
export async function shredReceipt(hash: string): Promise<void> {
  const row = getReceipt(hash);
  if (!row) throw new ReceiptError("Unknown receipt", 404);
  await blobs.delete(hash);
  db.prepare("UPDATE receipts SET shredded_at = ? WHERE hash = ?").run(nowSeconds(), hash);
}

/**
 * Demo only: flips one byte of the stored ciphertext so the in-browser hash
 * check shows "Hash Mismatch — Altered File"; calling again restores it.
 */
export async function toggleTamper(hash: string): Promise<{ tampered: boolean }> {
  if (!config.enableDemoControls) throw new ReceiptError("Demo controls are disabled", 403);
  const row = getReceipt(hash);
  if (!row || row.shredded_at) throw new ReceiptError("Unknown or shredded receipt", 404);
  const bytes = await blobs.get(hash);
  if (!bytes) throw new ReceiptError("Ciphertext missing", 404);

  if (row.tampered_offset === null) {
    const offset = Math.floor(bytes.length / 2);
    const original = bytes[offset]!;
    bytes[offset] = original ^ 0x01;
    await blobs.put(hash, bytes);
    db.prepare("UPDATE receipts SET tampered_offset = ?, tampered_original = ? WHERE hash = ?").run(
      offset,
      original,
      hash,
    );
    return { tampered: true };
  }

  const { tampered_original: original } = db
    .prepare("SELECT tampered_original FROM receipts WHERE hash = ?")
    .get(hash) as { tampered_original: number };
  bytes[row.tampered_offset] = original;
  await blobs.put(hash, bytes);
  db.prepare("UPDATE receipts SET tampered_offset = NULL, tampered_original = NULL WHERE hash = ?").run(hash);
  return { tampered: false };
}
