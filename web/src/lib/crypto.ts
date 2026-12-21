// Browser-side receipt encryption (Web Crypto only, no libraries).
//
// Key hierarchy:
//   jar key  — one AES-256-GCM key per jar, generated in this browser and kept
//              in IndexedDB as a NON-extractable CryptoKey.
//   data key — a fresh AES-256-GCM key per file (receipt, bill or note). It
//              encrypts the file, then is itself encrypted ("wrapped") under
//              the jar key and stored by the file's ciphertext hash.
//
// Crypto-shredding deletes a file's wrapped data key. Without it the stored
// ciphertext can never be decrypted again, while the SHA-256 recorded on-chain
// stays as a content-free audit trail.
//
// Merchant links carry their data key in the URL fragment (#k=...), which the
// browser never sends to the server.
//
// Envelope: version (1 byte) ‖ IV (12 bytes) ‖ AES-GCM(payload)
// Payload:  header length (4 bytes BE) ‖ header JSON ‖ file bytes

const ENVELOPE_VERSION = 1;
const IV_BYTES = 12;
const DB_NAME = "ratejar-keys";
const STORES = ["jarKeys", "dataKeys", "linkKeys"] as const;
type Store = (typeof STORES)[number];

export interface FileHeader {
  name: string;
  type: string;
  size: number;
  createdAt: number;
}

interface WrappedKey {
  jarId: number;
  /** Household vault the jar belongs to; absent for the demo vault. */
  scope?: string;
  iv: Uint8Array;
  wrapped: Uint8Array;
}

// ----- IndexedDB -------------------------------------------------------------

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      for (const store of STORES) {
        if (!req.result.objectStoreNames.contains(store)) req.result.createObjectStore(store);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function idb<T>(store: Store, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = run(tx.objectStore(store));
    req.onsuccess = () => resolve(req.result as T);
    req.onerror = () => reject(req.error);
  });
}

const idbGet = <T>(store: Store, key: IDBValidKey) => idb<T | undefined>(store, "readonly", (s) => s.get(key));
const idbPut = (store: Store, key: IDBValidKey, value: unknown) => idb<void>(store, "readwrite", (s) => s.put(value, key));
const idbDelete = (store: Store, key: IDBValidKey) => idb<void>(store, "readwrite", (s) => s.delete(key));
const idbKeys = (store: Store) => idb<IDBValidKey[]>(store, "readonly", (s) => s.getAllKeys());

// ----- Primitives --------------------------------------------------------------

/** Copies into a fresh ArrayBuffer-backed view (what Web Crypto's types expect). */
function buf(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(bytes.byteLength);
  out.set(bytes);
  return out;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", buf(bytes));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256Text(text: string): Promise<string> {
  return sha256Hex(new TextEncoder().encode(text));
}

function randomBytes(size: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(size));
}

function newDataKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
}

function importDataKey(raw: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", buf(raw), { name: "AES-GCM" }, true, ["encrypt", "decrypt"]);
}

async function exportRaw(key: CryptoKey): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.exportKey("raw", key));
}

// ----- Jar keys ------------------------------------------------------------------

// Jar numbers repeat across households, so keys are scoped by vault. The demo
// vault keeps the plain jar number used before households existed.
let keyScope = "";
export function setKeyScope(vaultId: string | null): void {
  keyScope = vaultId ?? "";
}

async function jarKey(jarId: number, scope = keyScope): Promise<CryptoKey> {
  const id: IDBValidKey = scope ? `${scope}:${jarId}` : jarId;
  const existing = await idbGet<CryptoKey>("jarKeys", id);
  if (existing) return existing;
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  await idbPut("jarKeys", id, key);
  return key;
}

async function wrap(jarId: number, dataKey: CryptoKey): Promise<WrappedKey> {
  const iv = randomBytes(IV_BYTES);
  const wrapped = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await jarKey(jarId), buf(await exportRaw(dataKey)));
  return { jarId, ...(keyScope ? { scope: keyScope } : {}), iv, wrapped: new Uint8Array(wrapped) };
}

async function unwrap(entry: WrappedKey): Promise<CryptoKey> {
  const raw = await crypto.subtle.decrypt({ name: "AES-GCM", iv: buf(entry.iv) }, await jarKey(entry.jarId, entry.scope ?? ""), buf(entry.wrapped));
  return importDataKey(new Uint8Array(raw));
}

// ----- Envelope ------------------------------------------------------------------

async function seal(key: CryptoKey, header: FileHeader, data: Uint8Array): Promise<Uint8Array> {
  const headerBytes = new TextEncoder().encode(JSON.stringify(header));
  const payload = new Uint8Array(4 + headerBytes.length + data.length);
  new DataView(payload.buffer).setUint32(0, headerBytes.length);
  payload.set(headerBytes, 4);
  payload.set(data, 4 + headerBytes.length);

  const iv = randomBytes(IV_BYTES);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, payload));
  const out = new Uint8Array(1 + IV_BYTES + ciphertext.length);
  out[0] = ENVELOPE_VERSION;
  out.set(iv, 1);
  out.set(ciphertext, 1 + IV_BYTES);
  return out;
}

async function open(key: CryptoKey, envelope: Uint8Array): Promise<{ header: FileHeader; data: Uint8Array }> {
  if (envelope[0] !== ENVELOPE_VERSION) throw new Error("Unknown envelope version");
  const iv = envelope.slice(1, 1 + IV_BYTES);
  const payload = new Uint8Array(
    await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, buf(envelope.slice(1 + IV_BYTES))),
  );
  const headerLength = new DataView(payload.buffer).getUint32(0);
  const header = JSON.parse(new TextDecoder().decode(payload.slice(4, 4 + headerLength))) as FileHeader;
  return { header, data: payload.slice(4 + headerLength) };
}

function headerFor(file: { name: string; type: string; size: number }): FileHeader {
  return { name: file.name, type: file.type || "application/octet-stream", size: file.size, createdAt: Date.now() };
}

// ----- Public API ---------------------------------------------------------------

export interface Encrypted {
  ciphertext: Uint8Array;
  hash: string;
}

/** Encrypts a file for a jar and keeps its wrapped data key for this browser. */
export async function encryptForJar(jarId: number, file: File): Promise<Encrypted> {
  const dataKey = await newDataKey();
  const ciphertext = await seal(dataKey, headerFor(file), new Uint8Array(await file.arrayBuffer()));
  const hash = await sha256Hex(ciphertext);
  await idbPut("dataKeys", hash, await wrap(jarId, dataKey));
  return { ciphertext, hash };
}

/** Encrypts a short text note (override justification) for a jar. */
export async function encryptNote(jarId: number, text: string): Promise<Encrypted> {
  const bytes = new TextEncoder().encode(text);
  const dataKey = await newDataKey();
  const ciphertext = await seal(dataKey, { name: "note.txt", type: "text/plain", size: bytes.length, createdAt: Date.now() }, bytes);
  const hash = await sha256Hex(ciphertext);
  await idbPut("dataKeys", hash, await wrap(jarId, dataKey));
  return { ciphertext, hash };
}

export async function hasKey(hash: string): Promise<boolean> {
  return (await idbGet<WrappedKey>("dataKeys", hash)) !== undefined;
}

/** Decrypts ciphertext whose key this browser holds. Throws if shredded or altered. */
export async function decrypt(hash: string, ciphertext: Uint8Array): Promise<{ header: FileHeader; data: Uint8Array }> {
  const entry = await idbGet<WrappedKey>("dataKeys", hash);
  if (!entry) throw new Error("No key in this browser (shredded, or encrypted on another device)");
  return open(await unwrap(entry), ciphertext);
}

/** Destroys the data key: the ciphertext becomes permanently unreadable. */
export async function shredKey(hash: string): Promise<void> {
  await idbDelete("dataKeys", hash);
}

// ----- Merchant links -----------------------------------------------------------

function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array {
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(text.length / 4) * 4, "=");
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

/** New data key for a merchant link; returns the fragment the link must carry. */
export async function createLinkKey(token: string, jarId: number): Promise<string> {
  const dataKey = await newDataKey();
  await idbPut("linkKeys", token, await wrap(jarId, dataKey));
  return `k=${toBase64Url(await exportRaw(dataKey))}`;
}

/** Merchant side: encrypt with the key taken from the URL fragment. */
export async function encryptWithFragmentKey(fragment: string, file: File): Promise<Encrypted> {
  const raw = new URLSearchParams(fragment.replace(/^#/, "")).get("k");
  if (!raw) throw new Error("This link is missing its encryption key");
  const key = await importDataKey(fromBase64Url(raw));
  const ciphertext = await seal(key, headerFor(file), new Uint8Array(await file.arrayBuffer()));
  return { ciphertext, hash: await sha256Hex(ciphertext) };
}

/** Pending merchant-link tokens this browser created. */
export async function pendingLinkTokens(): Promise<string[]> {
  return (await idbKeys("linkKeys")).map(String);
}

/** Once a merchant uploaded, file the link's key under the receipt hash. */
export async function claimLinkKey(token: string, receiptHash: string): Promise<void> {
  const entry = await idbGet<WrappedKey>("linkKeys", token);
  if (!entry) return;
  await idbPut("dataKeys", receiptHash, entry);
  await idbDelete("linkKeys", token);
}

export async function dropLinkKey(token: string): Promise<void> {
  await idbDelete("linkKeys", token);
}
