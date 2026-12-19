// SQLite metadata store (better-sqlite3).
//
// Holds only non-personal metadata: hashes, jar ids, enums, amounts, rates,
// timestamps and transaction hashes. Receipt contents are AES-256-GCM
// ciphertext in blob storage and are never readable here. The file and its
// directory are created on first run (both are gitignored).

import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";
import { config } from "./config.js";

mkdirSync(dirname(config.databasePath), { recursive: true });

export const db = new Database(config.databasePath);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS fx_quotes (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    source      TEXT    NOT NULL,           -- relay_a | relay_b
    provider    TEXT    NOT NULL,           -- FX API the relay read
    rate        TEXT    NOT NULL,           -- PHP per USD x 10^7 (bigint as text)
    observed_at INTEGER NOT NULL,           -- unix seconds the quote refers to
    simulated   INTEGER NOT NULL DEFAULT 0  -- 1 when produced by a demo control
  );
  CREATE INDEX IF NOT EXISTS fx_quotes_observed ON fx_quotes (observed_at);

  CREATE TABLE IF NOT EXISTS relay_submissions (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    source     TEXT    NOT NULL,
    rate       TEXT    NOT NULL,
    timestamp  INTEGER NOT NULL,
    tx_hash    TEXT,
    error      TEXT,
    simulated  INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS receipts (
    hash                 TEXT PRIMARY KEY,  -- SHA-256 of the ciphertext, hex
    jar_id               INTEGER NOT NULL,
    category             TEXT    NOT NULL,
    role                 TEXT    NOT NULL,  -- Family | Merchant
    amount_hint          TEXT    NOT NULL,
    replaces_hash        TEXT,
    size                 INTEGER NOT NULL,
    created_at           INTEGER NOT NULL,
    onchain_tx           TEXT,
    shredded_at          INTEGER,
    tampered_offset      INTEGER,           -- demo only: flipped byte position
    tampered_original    INTEGER            -- demo only: original byte value
  );
  CREATE INDEX IF NOT EXISTS receipts_jar ON receipts (jar_id);

  CREATE TABLE IF NOT EXISTS merchant_links (
    token_hash   TEXT PRIMARY KEY,          -- SHA-256 of the link token; the token itself is never stored
    jar_id       INTEGER NOT NULL,
    category     TEXT    NOT NULL,
    expires_at   INTEGER NOT NULL,
    created_at   INTEGER NOT NULL,
    used_at      INTEGER,
    receipt_hash TEXT
  );

  CREATE TABLE IF NOT EXISTS attestations (
    hash       TEXT PRIMARY KEY,            -- SHA-256 of the canonical signed payload
    payload    TEXT    NOT NULL,            -- canonical JSON (hashed parties only)
    signature  TEXT    NOT NULL,            -- Ed25519, hex
    signer     TEXT    NOT NULL,            -- G... address of the attesting key
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS keeper_log (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    kind       TEXT    NOT NULL,            -- trigger_order | expire_override
    ref        INTEGER NOT NULL,
    outcome    TEXT    NOT NULL,            -- submitted | skipped | failed
    detail     TEXT,
    tx_hash    TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

export function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

export function getSetting(key: string): string | undefined {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as
    | { value: string }
    | undefined;
  return row?.value;
}

export function setSetting(key: string, value: string): void {
  db.prepare(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(key, value);
}
