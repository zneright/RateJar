// Travel-Rule attestation stub.
//
// Binds a signed, off-chain counterparty attestation to a padala order. Only
// the SHA-256 of the canonical payload goes on-chain (as the order's
// `attestation_hash`). The server accepts party *hashes* only — never names,
// account numbers or other personal data — and refuses anything else.
//
// This is a stub that shows the data flow for BSP Circular 1108 / M-2023-042 /
// Circular 1206 style counterparty information; it is not a licensed VASP
// integration.

import { createHash } from "node:crypto";
import { config } from "./config.js";
import { db, nowSeconds } from "./db.js";
import { loadKeypair } from "./signers.js";

const HASH = /^[0-9a-f]{64}$/;
const PARTNER_ID = /^[A-Za-z0-9._-]{1,64}$/;

export interface AttestationInput {
  partnerId: string;
  senderHash: string;
  recipientHash: string;
  amountUsdc: string;
}

export interface Attestation {
  hash: string;
  payload: Record<string, string | number>;
  signature: string;
  signer: string;
  createdAt: number;
}

export class AttestationInputError extends Error {}

/** JSON with keys sorted, so the same payload always hashes the same. */
function canonicalJson(value: Record<string, string | number>): string {
  const sorted = Object.keys(value)
    .sort()
    .reduce<Record<string, string | number>>((out, key) => {
      out[key] = value[key]!;
      return out;
    }, {});
  return JSON.stringify(sorted);
}

export function createAttestation(input: AttestationInput): Attestation {
  if (!PARTNER_ID.test(input.partnerId)) throw new AttestationInputError("partnerId must be a short identifier");
  if (!HASH.test(input.senderHash) || !HASH.test(input.recipientHash)) {
    throw new AttestationInputError("senderHash and recipientHash must be SHA-256 hex digests (hash parties client-side)");
  }
  if (!/^\d+(\.\d{1,7})?$/.test(input.amountUsdc)) throw new AttestationInputError("amountUsdc must be a decimal amount");

  const createdAt = nowSeconds();
  const payload = {
    version: 1,
    purpose: "FAMILY_SUPPORT",
    partner_id: input.partnerId,
    sender_hash: input.senderHash,
    recipient_hash: input.recipientHash,
    amount_usdc: input.amountUsdc,
    network: config.networkPassphrase,
    created_at: createdAt,
  };
  const canonical = canonicalJson(payload);
  const digest = createHash("sha256").update(canonical).digest();
  const key = loadKeypair(config.identities.attestation);
  const signature = Buffer.from(key.sign(digest)).toString("hex");
  const hash = digest.toString("hex");

  db.prepare(
    "INSERT OR IGNORE INTO attestations (hash, payload, signature, signer, created_at) VALUES (?, ?, ?, ?, ?)",
  ).run(hash, canonical, signature, key.publicKey(), createdAt);

  return { hash, payload, signature, signer: key.publicKey(), createdAt };
}

export function getAttestation(hash: string): Attestation | null {
  const row = db
    .prepare("SELECT hash, payload, signature, signer, created_at FROM attestations WHERE hash = ?")
    .get(hash) as { hash: string; payload: string; signature: string; signer: string; created_at: number } | undefined;
  if (!row) return null;
  return {
    hash: row.hash,
    payload: JSON.parse(row.payload) as Record<string, string | number>,
    signature: row.signature,
    signer: row.signer,
    createdAt: row.created_at,
  };
}
