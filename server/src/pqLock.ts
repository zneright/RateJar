// CAP-87 post-quantum lock bookkeeping.
//
// A household owner can deploy a `pq_guardian` contract (one ML-DSA-65 public
// key, bound to their vault) and register it on the vault. The ML-DSA secret
// is generated and kept in the owner's browser; the server only records which
// guardian belongs to which owner, so it knows whose auth entries the owner may
// sign. The real check runs on-chain in the guardian's `__check_auth`.

import { createHash } from "node:crypto";
import { StrKey } from "@stellar/stellar-sdk";
import { db, nowSeconds } from "./db.js";
import { txUrl } from "./chain.js";
import { deployGuardian, SponsorError } from "./sponsor.js";

/** Size in bytes of an encoded ML-DSA-65 public key (FIPS 204). */
export const ML_DSA_65_PUBLIC_KEY_LEN = 1952;

interface GuardianRow {
  address: string;
  vault_id: string;
  owner: string;
  key_hash: string;
  deploy_tx: string | null;
  created_at: number;
}

/** Guardians on a vault whose ML-DSA key `owner` holds. */
export function guardiansOwnedBy(vaultId: string, owner: string): string[] {
  const rows = db.prepare("SELECT address FROM pq_guardians WHERE vault_id = ? AND owner = ?").all(vaultId, owner) as {
    address: string;
  }[];
  return rows.map((row) => row.address);
}

export function guardianInfo(address: string): GuardianRow | null {
  return (db.prepare("SELECT * FROM pq_guardians WHERE address = ?").get(address) as GuardianRow | undefined) ?? null;
}

/** Deploys a guardian for the vault owner's new ML-DSA-65 public key (base64). */
export async function createGuardian(vaultId: string, owner: string, publicKeyBase64: unknown) {
  if (typeof publicKeyBase64 !== "string") throw new SponsorError("publicKey must be base64");
  const publicKey = Buffer.from(publicKeyBase64, "base64");
  if (publicKey.length !== ML_DSA_65_PUBLIC_KEY_LEN) {
    throw new SponsorError(`An ML-DSA-65 public key is ${ML_DSA_65_PUBLIC_KEY_LEN} bytes, got ${publicKey.length}`);
  }
  if (!StrKey.isValidContract(vaultId)) throw new SponsorError("Unknown vault");

  const { guardianId, hash } = await deployGuardian(vaultId, publicKey);
  const keyHash = createHash("sha256").update(publicKey).digest("hex");
  db.prepare(
    "INSERT INTO pq_guardians (address, vault_id, owner, key_hash, deploy_tx, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(guardianId, vaultId, owner, keyHash, hash, nowSeconds());
  return { guardian: guardianId, keyHash, hash, url: txUrl(hash) };
}
