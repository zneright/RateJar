// SQLite snapshots in Supabase Storage, for hosts without a persistent disk.
//
// Free web hosts (Render's free plan, for one) wipe the filesystem on every
// restart, deploy and sleep. With DB_BACKUP=supabase the server:
//   * restores the last snapshot on boot, before the database is opened;
//   * takes a consistent online snapshot (better-sqlite3 `backup`) every
//     DB_BACKUP_INTERVAL_MS and uploads it only when it changed;
//   * uploads a final snapshot on SIGTERM, which hosts send before stopping.
// At worst the last interval's writes are lost. The snapshot holds the same
// non-personal metadata as the database itself, and the bucket must be private.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Database } from "better-sqlite3";
import { config } from "./config.js";
import { freshUrl } from "./storage.js";

const OBJECT_PATH = "_backup/ratejar.db";

let lastUploaded = "";
let running: Promise<boolean> | null = null;

export function backupsEnabled(): boolean {
  return config.dbBackup === "supabase";
}

function target() {
  const { url, serviceRoleKey, bucket } = config.supabase;
  if (!url || !serviceRoleKey) throw new Error("DB_BACKUP=supabase needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY");
  return {
    url: `${url.replace(/\/$/, "")}/storage/v1/object/${bucket}/${OBJECT_PATH}`,
    headers: { Authorization: `Bearer ${serviceRoleKey}`, apikey: serviceRoleKey },
  };
}

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** Downloads the last snapshot if there is no local database yet. Call before opening the database. */
export async function restoreDatabase(): Promise<"restored" | "no-snapshot" | "kept-local" | "off"> {
  if (!backupsEnabled()) return "off";
  if (existsSync(config.databasePath)) return "kept-local";
  const { url, headers } = target();
  // The snapshot is overwritten every 30 s; a cached copy would restore old data.
  const res = await fetch(freshUrl(url), { headers, cache: "no-store" });
  // Supabase answers 400 or 404 for an object that doesn't exist yet.
  if (res.status === 400 || res.status === 404) return "no-snapshot";
  if (!res.ok) throw new Error(`Database snapshot download failed: ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  mkdirSync(dirname(config.databasePath), { recursive: true });
  writeFileSync(config.databasePath, bytes);
  lastUploaded = sha256(bytes);
  return "restored";
}

/** Uploads a consistent snapshot if the database changed since the last upload. */
export function backupDatabase(db: Database): Promise<boolean> {
  running ??= snapshot(db).finally(() => {
    running = null;
  });
  return running;
}

async function snapshot(db: Database): Promise<boolean> {
  const file = `${config.databasePath}.snapshot`;
  try {
    await db.backup(file);
    const bytes = readFileSync(file);
    const hash = sha256(bytes);
    if (hash === lastUploaded) return false;
    const { url, headers } = target();
    const res = await fetch(url, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/octet-stream", "x-upsert": "true" },
      body: bytes,
    });
    if (!res.ok) throw new Error(`Database snapshot upload failed: ${res.status}`);
    lastUploaded = hash;
    return true;
  } finally {
    rmSync(file, { force: true });
  }
}

/** Periodic snapshots plus a last one when the host stops the process. */
export function startDatabaseBackups(db: Database): void {
  if (!backupsEnabled()) return;
  const run = () =>
    backupDatabase(db).catch((error: unknown) => console.error("[backup]", error instanceof Error ? error.message : error));
  setInterval(run, config.dbBackupIntervalMs).unref();
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.once(signal, () => {
      void run().finally(() => process.exit(0));
    });
  }
  console.log(`[backup] SQLite snapshots to Supabase Storage every ${Math.round(config.dbBackupIntervalMs / 1000)}s`);
}
