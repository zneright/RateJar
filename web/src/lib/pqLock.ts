// CAP-87 post-quantum lock, browser side.
//
// The vault owner's browser makes an ML-DSA-65 key (@noble/post-quantum, the
// JavaScript library Stellar's docs point to), keeps the 32-byte seed in this
// browser's localStorage next to the quick account, and sends only the public
// key to the server, which deploys a `pq_guardian` contract for it. While the
// lock is on, payout changes and lifting a freeze need this key's signature
// over the Soroban authorization payload, verified on-chain by the guardian.
//
// Only that authorization is post-quantum. The transaction envelope, the fee
// payer and the owner's own account still sign with Ed25519.

const STORE = "ratejar.pq-keys";
/** FIPS 204 context the guardian contract verifies with. */
const CONTEXT = new TextEncoder().encode("ratejar-pq-lock/v1");

interface StoredKey {
  vaultId: string;
  /** Hex seed; set before the guardian exists, so a failed deploy can retry with the same key. */
  seed: string;
  guardian: string | null;
}

const mlDsa = () => import("@noble/post-quantum/ml-dsa.js").then((m) => m.ml_dsa65);

function load(): StoredKey[] {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? "[]") as StoredKey[];
  } catch {
    return [];
  }
}

function save(keys: StoredKey[]): void {
  localStorage.setItem(STORE, JSON.stringify(keys));
}

const hexToBytes = (hex: string) => Uint8Array.from(hex.match(/../g)!.map((b) => parseInt(b, 16)));
const bytesToHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/** True if this browser holds the ML-DSA key for the guardian. */
export function hasGuardianKey(guardian: string): boolean {
  return load().some((k) => k.guardian === guardian);
}

/**
 * A key for a vault that has no guardian yet: reuses an unfinished one, so a
 * deploy that failed halfway doesn't leave a second orphan key behind.
 */
export async function pendingKey(vaultId: string): Promise<{ seed: string; publicKeyBase64: string }> {
  const keys = load();
  let entry = keys.find((k) => k.vaultId === vaultId && k.guardian === null);
  if (!entry) {
    entry = { vaultId, seed: bytesToHex(crypto.getRandomValues(new Uint8Array(32))), guardian: null };
    save([...keys, entry]);
  }
  const { publicKey } = (await mlDsa()).keygen(hexToBytes(entry.seed));
  let binary = "";
  publicKey.forEach((b) => (binary += String.fromCharCode(b)));
  return { seed: entry.seed, publicKeyBase64: btoa(binary) };
}

/** Records which guardian contract a pending key belongs to. */
export function bindGuardian(seed: string, guardian: string): void {
  save(load().map((k) => (k.seed === seed ? { ...k, guardian } : k)));
}

/** Signs a guardian's auth entry with ML-DSA-65; returns the signed entry as base64 XDR. */
export async function signGuardianEntry(guardian: string, entry: string, validUntil: number, passphrase: string): Promise<string> {
  const key = load().find((k) => k.guardian === guardian);
  if (!key) {
    throw new Error("This change needs the post-quantum key, which is saved on the device that turned the lock on.");
  }
  const [{ authorizeEntry, nativeToScVal, xdr }, dsa] = await Promise.all([import("@stellar/stellar-sdk"), mlDsa()]);
  const { secretKey } = dsa.keygen(hexToBytes(key.seed));
  const signed = await authorizeEntry(
    xdr.SorobanAuthorizationEntry.fromXdr(entry, "base64"),
    // The guardian's __check_auth takes the raw 3309-byte signature over the 32-byte payload.
    async (_preimage, payload) => ({ signatureScVal: nativeToScVal(dsa.sign(payload, secretKey, { context: CONTEXT })) }),
    validUntil,
    passphrase,
  );
  return signed.toXdr("base64");
}
