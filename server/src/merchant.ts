// Single-use, scoped merchant upload links (/upload/:token).
//
// A link is bound to one jar and one receipt category, expires, and works
// exactly once. Its holder can upload one encrypted invoice and learn its
// on-chain hash — nothing else: no balances, no other jars, no past receipts.
// Only the token's SHA-256 is stored, so a database leak does not leak links.
//
// The encryption key for the invoice travels in the link's URL fragment
// (#k=...), which browsers never send to the server.

import { createHash, randomBytes } from "node:crypto";
import { ChainError, invoke } from "./chain.js";
import { config, contractsConfigured } from "./config.js";
import { db, nowSeconds } from "./db.js";
import {
  CATEGORY_TO_CHAIN,
  ReceiptError,
  setOnchainTx,
  storeReceipt,
  type Category,
  type ReceiptRow,
} from "./receipts.js";
import { loadKeypair } from "./signers.js";
import { blobs } from "./storage.js";

const MAX_TTL_MINUTES = 7 * 24 * 60;

function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

interface LinkRow {
  token_hash: string;
  vault_id: string | null;
  jar_id: number;
  category: Category;
  expires_at: number;
  created_at: number;
  used_at: number | null;
  receipt_hash: string | null;
}

export function createLink(jarId: number, category: Category, ttlMinutes: number, vaultId = config.contracts.vault) {
  if (!Number.isInteger(jarId) || jarId < 1) throw new ReceiptError("Invalid jar id");
  const ttl = Math.min(Math.max(Math.floor(ttlMinutes), 5), MAX_TTL_MINUTES);
  const token = randomBytes(24).toString("base64url");
  const createdAt = nowSeconds();
  const expiresAt = createdAt + ttl * 60;
  db.prepare(
    "INSERT INTO merchant_links (token_hash, vault_id, jar_id, category, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(tokenHash(token), vaultId, jarId, category, expiresAt, createdAt);
  return { token, path: `/upload/${token}`, jarId, category, expiresAt };
}

/** What a merchant may see about their link: its scope and state only. */
export function describeLink(token: string) {
  const row = db.prepare("SELECT * FROM merchant_links WHERE token_hash = ?").get(tokenHash(token)) as
    | LinkRow
    | undefined;
  if (!row) return null;
  const state = row.used_at ? "used" : row.expires_at <= nowSeconds() ? "expired" : "open";
  return { category: row.category, expiresAt: row.expires_at, state, receiptHash: row.receipt_hash };
}

export async function uploadWithLink(
  token: string,
  ciphertext: Uint8Array,
  amountHint: string,
  declaredHash?: string,
): Promise<{ receipt: ReceiptRow; txHash: string | null; txUrl: string | null }> {
  const hash = tokenHash(token);
  const now = nowSeconds();
  // Claim the link atomically so two parallel uploads cannot both succeed.
  const claimed = db
    .prepare(
      "UPDATE merchant_links SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?",
    )
    .run(now, hash, now);
  if (claimed.changes !== 1) throw new ReceiptError("This upload link is invalid, expired or already used", 410);

  const link = db.prepare("SELECT * FROM merchant_links WHERE token_hash = ?").get(hash) as LinkRow;
  const vaultId = link.vault_id ?? config.contracts.vault;
  let receipt: ReceiptRow;
  try {
    receipt = await storeReceipt({
      ciphertext,
      vaultId,
      jarId: link.jar_id,
      category: link.category,
      role: "Merchant",
      amountHint,
      declaredHash,
    });
  } catch (error) {
    db.prepare("UPDATE merchant_links SET used_at = NULL WHERE token_hash = ?").run(hash);
    throw error;
  }

  let txHash: string | null = null;
  let url: string | null = null;
  if (contractsConfigured()) {
    const recorder = loadKeypair(config.identities.keeper);
    try {
      const res = await invoke(
        vaultId,
        "record_receipt",
        {
          uploader: recorder.publicKey(),
          jar_id: BigInt(link.jar_id),
          hash: Buffer.from(receipt.hash, "hex"),
          amount_hint: BigInt(amountHint),
          category: { tag: CATEGORY_TO_CHAIN[link.category], values: undefined },
          role: { tag: "Merchant", values: undefined },
          replaces_hash: undefined,
        },
        recorder,
      );
      txHash = res.hash;
      url = res.url;
      setOnchainTx(receipt.hash, res.hash);
    } catch (error) {
      // Roll back so the merchant can retry with the same link.
      await blobs.delete(receipt.hash);
      db.prepare("DELETE FROM receipts WHERE hash = ?").run(receipt.hash);
      db.prepare("UPDATE merchant_links SET used_at = NULL WHERE token_hash = ?").run(hash);
      throw error instanceof ChainError ? error : new ReceiptError(String(error), 502);
    }
  }
  db.prepare("UPDATE merchant_links SET receipt_hash = ? WHERE token_hash = ?").run(receipt.hash, hash);
  return { receipt, txHash, txUrl: url };
}
