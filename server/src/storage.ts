// Ciphertext blob storage.
//
// Blobs are AES-256-GCM ciphertext produced in the browser; the server never
// holds a decryption key. The default driver writes to server/storage-blobs/
// (gitignored, created on first run). STORAGE_DRIVER=supabase uses Supabase
// Storage over its REST API instead.

import { mkdirSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { config } from "./config.js";

export interface BlobStore {
  readonly driver: string;
  put(hash: string, data: Uint8Array): Promise<void>;
  get(hash: string): Promise<Uint8Array | null>;
  delete(hash: string): Promise<void>;
}

const HASH_PATTERN = /^[0-9a-f]{64}$/;

function assertHash(hash: string): void {
  if (!HASH_PATTERN.test(hash)) throw new Error("Blob key must be a lowercase SHA-256 hex digest");
}

class LocalBlobStore implements BlobStore {
  readonly driver = "local";

  constructor(private readonly dir: string) {
    mkdirSync(dir, { recursive: true });
  }

  private path(hash: string): string {
    assertHash(hash);
    return join(this.dir, `${hash}.bin`);
  }

  async put(hash: string, data: Uint8Array): Promise<void> {
    await writeFile(this.path(hash), data);
  }

  async get(hash: string): Promise<Uint8Array | null> {
    try {
      return new Uint8Array(await readFile(this.path(hash)));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  async delete(hash: string): Promise<void> {
    await rm(this.path(hash), { force: true });
  }
}

class SupabaseBlobStore implements BlobStore {
  readonly driver = "supabase";

  constructor(
    private readonly url: string,
    private readonly key: string,
    private readonly bucket: string,
  ) {}

  private objectUrl(hash: string): string {
    assertHash(hash);
    return `${this.url}/storage/v1/object/${this.bucket}/${hash}.bin`;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return { Authorization: `Bearer ${this.key}`, apikey: this.key, ...extra };
  }

  async put(hash: string, data: Uint8Array): Promise<void> {
    const res = await fetch(this.objectUrl(hash), {
      method: "POST",
      headers: this.headers({ "Content-Type": "application/octet-stream", "x-upsert": "true" }),
      body: Buffer.from(data),
    });
    if (!res.ok) throw new Error(`Supabase upload failed: ${res.status}`);
  }

  async get(hash: string): Promise<Uint8Array | null> {
    // Supabase's CDN keeps serving an overwritten object's old bytes for a while;
    // a unique query string always reads the current version.
    const res = await fetch(freshUrl(this.objectUrl(hash)), { headers: this.headers(), cache: "no-store" });
    if (res.status === 400 || res.status === 404) return null;
    if (!res.ok) throw new Error(`Supabase download failed: ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  }

  async delete(hash: string): Promise<void> {
    const res = await fetch(this.objectUrl(hash), { method: "DELETE", headers: this.headers() });
    if (!res.ok && res.status !== 404) throw new Error(`Supabase delete failed: ${res.status}`);
  }
}

/** Bypasses CDN caches that ignore overwrites (Supabase Storage on the free plan). */
export function freshUrl(url: string): string {
  return `${url}?v=${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function createStore(): BlobStore {
  if (config.storageDriver === "supabase") {
    const { url, serviceRoleKey, bucket } = config.supabase;
    if (!url || !serviceRoleKey) {
      throw new Error("STORAGE_DRIVER=supabase needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY");
    }
    return new SupabaseBlobStore(url.replace(/\/$/, ""), serviceRoleKey, bucket);
  }
  return new LocalBlobStore(config.blobDir);
}

export const blobs: BlobStore = createStore();
