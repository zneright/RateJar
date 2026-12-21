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

  -- Accounts: a G... key (quick test account) or a C... passkey smart wallet.
  -- The first name is the only personal detail, kept here and never on-chain.
  CREATE TABLE IF NOT EXISTS accounts (
    address    TEXT PRIMARY KEY,
    kind       TEXT    NOT NULL,            -- local | passkey
    name       TEXT    NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,            -- SHA-256 of the bearer token; the token itself is never stored
    address    TEXT    NOT NULL,
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS auth_challenges (
    address    TEXT PRIMARY KEY,
    challenge  TEXT    NOT NULL,            -- random message (local) or unsigned auth entry XDR (passkey)
    expires_at INTEGER NOT NULL
  );

  -- One vault per OFW household.
  CREATE TABLE IF NOT EXISTS households (
    vault_id   TEXT PRIMARY KEY,
    owner      TEXT    NOT NULL,
    name       TEXT    NOT NULL,
    deploy_tx  TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS members (
    vault_id  TEXT    NOT NULL,
    address   TEXT    NOT NULL,
    role      TEXT    NOT NULL,             -- ofw | family | cosigner
    joined_at INTEGER NOT NULL,
    PRIMARY KEY (vault_id, address)
  );

  CREATE TABLE IF NOT EXISTS invites (
    token_hash TEXT PRIMARY KEY,            -- SHA-256 of the invite token
    vault_id   TEXT    NOT NULL,
    role       TEXT    NOT NULL,            -- family | cosigner
    created_by TEXT    NOT NULL,
    expires_at INTEGER NOT NULL,
    used_by    TEXT,
    used_at    INTEGER
  );

  -- Vault calls waiting for user signatures (more than one for 2-of-2 approvals).
  CREATE TABLE IF NOT EXISTS signing_requests (
    id          TEXT PRIMARY KEY,
    vault_id    TEXT    NOT NULL,
    method      TEXT    NOT NULL,
    summary     TEXT    NOT NULL,           -- plain-language description for the other signer
    op_xdr      TEXT    NOT NULL,           -- invokeHostFunction op with unsigned auth entries
    needs       TEXT    NOT NULL,           -- JSON array of addresses that must sign
    signed      TEXT    NOT NULL DEFAULT '{}', -- JSON map address -> signed auth entry XDR
    valid_until INTEGER NOT NULL,           -- ledger the signatures expire at
    created_by  TEXT    NOT NULL,
    created_at  INTEGER NOT NULL,
    status      TEXT    NOT NULL DEFAULT 'pending', -- pending | submitted | failed | expired
    tx_hash     TEXT,
    error       TEXT
  );

  -- CAP-87 post-quantum guardians (ML-DSA-65 contract accounts), one or more per vault.
  -- The ML-DSA secret never reaches the server; only the key's SHA-256 is kept.
  CREATE TABLE IF NOT EXISTS pq_guardians (
    address    TEXT    PRIMARY KEY,
    vault_id   TEXT    NOT NULL,
    owner      TEXT    NOT NULL,
    key_hash   TEXT    NOT NULL,
    deploy_tx  TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS faucet_log (
    address    TEXT    NOT NULL,
    created_at INTEGER NOT NULL
  );
`);

// Per-household columns on tables created before Phase 7.
function addColumn(table: string, column: string, type: string): void {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!columns.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}
addColumn("receipts", "vault_id", "TEXT");
addColumn("merchant_links", "vault_id", "TEXT");

// Families: named groups of jars inside one owner's vault (Phase 10). An
// order's splits only name that family's jars, so no contract change is needed.
db.exec(`
  CREATE TABLE IF NOT EXISTS families (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    vault_id   TEXT    NOT NULL,
    name       TEXT    NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS family_jars (
    vault_id  TEXT    NOT NULL,
    jar_id    INTEGER NOT NULL,
    family_id INTEGER NOT NULL,
    PRIMARY KEY (vault_id, jar_id)
  );
`);
// NULL family_id: the owner and co-signers, who cover every family in the vault.
addColumn("members", "family_id", "INTEGER");
addColumn("invites", "family_id", "INTEGER");
// Every vault made before families existed becomes one family with the same name.
db.exec(`
  INSERT INTO families (vault_id, name, created_at)
    SELECT h.vault_id, h.name, h.created_at FROM households h
    WHERE NOT EXISTS (SELECT 1 FROM families f WHERE f.vault_id = h.vault_id);
  UPDATE members SET family_id = (SELECT MIN(f.id) FROM families f WHERE f.vault_id = members.vault_id)
    WHERE role = 'family' AND family_id IS NULL;
  UPDATE invites SET family_id = (SELECT MIN(f.id) FROM families f WHERE f.vault_id = invites.vault_id)
    WHERE role = 'family' AND family_id IS NULL;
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
