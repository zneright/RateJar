// Households (one vault per OFW sender), members, invites, profiles and the
// Testnet faucet. Names are the only personal detail and stay in this
// database; nothing here is written on-chain.

import { createHash, randomBytes } from "node:crypto";
import {
  Address,
  Asset,
  BASE_FEE,
  Keypair,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
} from "@stellar/stellar-sdk";
import { ChainError, decode, server, txUrl, withSource } from "./chain.js";
import { config } from "./config.js";
import { db, nowSeconds } from "./db.js";
import { loadKeypair } from "./signers.js";
import { deployVault } from "./sponsor.js";

export class HouseholdError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export type MemberRole = "ofw" | "family" | "cosigner";

const INVITE_SECONDS = 7 * 24 * 3600;
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

export function cleanName(value: unknown): string {
  const name = String(value ?? "").replace(/\s+/g, " ").trim();
  if (name.length < 1 || name.length > 40) throw new HouseholdError("Use a first name of 1 to 40 characters");
  return name;
}

export function getAccount(address: string) {
  return db.prepare("SELECT address, kind, name, created_at FROM accounts WHERE address = ?").get(address) as
    | { address: string; kind: string; name: string; created_at: number }
    | undefined;
}

export function setName(address: string, name: string): void {
  db.prepare("UPDATE accounts SET name = ? WHERE address = ?").run(cleanName(name), address);
}

export function memberRole(vaultId: string, address: string): MemberRole | null {
  const row = db.prepare("SELECT role FROM members WHERE vault_id = ? AND address = ?").get(vaultId, address) as
    | { role: MemberRole }
    | undefined;
  return row?.role ?? null;
}

export function householdsFor(address: string) {
  return db
    .prepare(
      `SELECT h.vault_id AS vaultId, h.name, h.owner, h.created_at AS createdAt, m.role, a.name AS ownerName
       FROM members m JOIN households h ON h.vault_id = m.vault_id
       LEFT JOIN accounts a ON a.address = h.owner
       WHERE m.address = ? ORDER BY m.joined_at`,
    )
    .all(address) as { vaultId: string; name: string; owner: string; createdAt: number; role: MemberRole; ownerName: string | null }[];
}

export function members(vaultId: string) {
  return db
    .prepare(
      `SELECT m.address, m.role, m.joined_at AS joinedAt, COALESCE(a.name, '') AS name, COALESCE(a.kind, '') AS kind
       FROM members m LEFT JOIN accounts a ON a.address = m.address
       WHERE m.vault_id = ? ORDER BY m.joined_at`,
    )
    .all(vaultId) as { address: string; role: MemberRole; joinedAt: number; name: string; kind: string }[];
}

export function isHousehold(vaultId: string): boolean {
  return Boolean(db.prepare("SELECT 1 FROM households WHERE vault_id = ?").get(vaultId));
}

/** Each household is its own vault deploy paid by the sponsor key, so cap them per owner. */
export const MAX_HOUSEHOLDS_PER_OWNER = 5;

/** Deploys a new vault for one of the OFW's families (an OFW may support several). */
export async function createHousehold(owner: string, name: string) {
  const title = cleanName(name);
  const owned = db.prepare("SELECT name FROM households WHERE owner = ?").all(owner) as { name: string }[];
  if (owned.length >= MAX_HOUSEHOLDS_PER_OWNER) {
    throw new HouseholdError(`You can have up to ${MAX_HOUSEHOLDS_PER_OWNER} families on Testnet`, 409);
  }
  if (owned.some((h) => h.name.toLowerCase() === title.toLowerCase())) {
    throw new HouseholdError(`You already have a family called "${title}". Pick another name.`, 409);
  }
  const { vaultId, hash } = await deployVault(owner);
  const now = nowSeconds();
  db.prepare("INSERT INTO households (vault_id, owner, name, deploy_tx, created_at) VALUES (?, ?, ?, ?, ?)").run(
    vaultId,
    owner,
    title,
    hash,
    now,
  );
  db.prepare("INSERT INTO members (vault_id, address, role, joined_at) VALUES (?, ?, 'ofw', ?)").run(vaultId, owner, now);
  return { vaultId, name: title, deployTx: hash, deployUrl: txUrl(hash) };
}

export function createInvite(vaultId: string, by: string, role: unknown) {
  if (memberRole(vaultId, by) !== "ofw") throw new HouseholdError("Only the OFW sender can invite people", 403);
  if (role !== "family" && role !== "cosigner") throw new HouseholdError("role must be family or cosigner");
  const token = randomBytes(18).toString("base64url");
  const expiresAt = nowSeconds() + INVITE_SECONDS;
  db.prepare("INSERT INTO invites (token_hash, vault_id, role, created_by, expires_at) VALUES (?, ?, ?, ?, ?)").run(
    sha256(token),
    vaultId,
    role,
    by,
    expiresAt,
  );
  return { token, path: `/join/${token}`, role, expiresAt };
}

interface InviteRow {
  token_hash: string;
  vault_id: string;
  role: MemberRole;
  created_by: string;
  expires_at: number;
  used_by: string | null;
}

/** What anyone holding the link may see: who invites them, and as what. */
export function describeInvite(token: string) {
  const row = db.prepare("SELECT * FROM invites WHERE token_hash = ?").get(sha256(token)) as InviteRow | undefined;
  if (!row) return null;
  const house = db.prepare("SELECT name, owner FROM households WHERE vault_id = ?").get(row.vault_id) as { name: string; owner: string };
  const owner = getAccount(house.owner);
  const state = row.used_by ? "used" : row.expires_at <= nowSeconds() ? "expired" : "open";
  return { householdName: house.name, ownerName: owner?.name || null, role: row.role, state, expiresAt: row.expires_at };
}

export function acceptInvite(token: string, address: string) {
  const hash = sha256(token);
  const row = db.prepare("SELECT * FROM invites WHERE token_hash = ?").get(hash) as InviteRow | undefined;
  if (!row) throw new HouseholdError("Unknown invite", 404);
  if (memberRole(row.vault_id, address)) throw new HouseholdError("You are already in this household", 409);
  const now = nowSeconds();
  const claimed = db
    .prepare("UPDATE invites SET used_by = ?, used_at = ? WHERE token_hash = ? AND used_by IS NULL AND expires_at > ?")
    .run(address, now, hash, now);
  if (claimed.changes !== 1) throw new HouseholdError("This invite is expired or already used", 410);
  db.prepare("INSERT INTO members (vault_id, address, role, joined_at) VALUES (?, ?, ?, ?)").run(row.vault_id, address, row.role, now);
  return householdsFor(address).find((h) => h.vaultId === row.vault_id)!;
}

// ----- Testnet faucet ---------------------------------------------------------

const FAUCET_UNITS = 100n * 10_000_000n; // 100 TUSDC
const FAUCET_COOLDOWN = 10 * 60;

async function accountExists(address: string): Promise<boolean> {
  try {
    await server.getAccount(address);
    return true;
  } catch {
    return false;
  }
}

/**
 * A G... key can only authorize Soroban calls once its account exists on the
 * ledger. On Testnet, create it with Friendbot (free test XLM). Returns true
 * when Friendbot was used.
 */
export async function ensureAccount(address: string): Promise<boolean> {
  if (!StrKey.isValidEd25519PublicKey(address) || config.networkPassphrase !== Networks.TESTNET) return false;
  if (await accountExists(address)) return false;
  const res = await fetch(`https://friendbot.stellar.org/?addr=${encodeURIComponent(address)}`);
  if (!res.ok && !(await accountExists(address))) {
    throw new HouseholdError("Friendbot could not create this Testnet account right now; try again", 502);
  }
  return true;
}

/**
 * Funds a new account: Friendbot XLM for a G... account, then 100 TUSDC
 * minted by the test issuer. A G... account needs a trustline first, which
 * only its owner can sign; the response says so and the browser adds it.
 */
export async function fund(address: string) {
  if (config.tokenMode !== "test" || !config.tokenAsset) {
    throw new HouseholdError("This deployment uses Circle Testnet USDC: get some at https://faucet.circle.com", 400);
  }
  const recent = db
    .prepare("SELECT 1 FROM faucet_log WHERE address = ? AND created_at > ?")
    .get(address, nowSeconds() - FAUCET_COOLDOWN);
  if (recent) throw new HouseholdError("Already funded in the last 10 minutes", 429);

  const isAccount = StrKey.isValidEd25519PublicKey(address);
  const friendbot = isAccount ? await ensureAccount(address) : false;

  try {
    const hash = await mintTest(address);
    db.prepare("INSERT INTO faucet_log (address, created_at) VALUES (?, ?)").run(address, nowSeconds());
    return { friendbot, minted: FAUCET_UNITS.toString(), hash, url: txUrl(hash) };
  } catch (error) {
    const text = error instanceof ChainError ? `${error.decoded.name} ${error.decoded.message}` : String(error);
    if (isAccount && /trustline|TrustlineMissing|#13/i.test(text)) {
      return { friendbot, needsTrustline: true, asset: config.tokenAsset };
    }
    throw error;
  }
}

function mintTest(to: string): Promise<string> {
  const issuer = loadKeypair(config.identities.testIssuer);
  return withSource(issuer.publicKey(), () => mintNow(to, issuer));
}

async function mintNow(to: string, issuer: Keypair): Promise<string> {
  const source = await server.getAccount(issuer.publicKey());
  const op = Operation.invokeContractFunction({
    contract: config.contracts.token,
    function: "mint",
    args: [Address.fromString(to).toScVal(), nativeToScVal(FAUCET_UNITS, { type: "i128" })],
  });
  let tx = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: config.networkPassphrase })
    .addOperation(op)
    .setTimeout(60)
    .build();
  try {
    tx = await server.prepareTransaction(tx);
  } catch (error) {
    throw new ChainError(decode(error), "mint");
  }
  tx.sign(issuer);
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") throw new ChainError(decode(sent.errorResult ?? sent), "mint");
  const final = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (final.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new ChainError(decode(final), "mint");
  return sent.hash;
}

/** The "CODE:ISSUER" asset a G... account must trust to hold the token. */
export function tokenAsset(): Asset | null {
  if (!config.tokenAsset) return null;
  const [code, issuer] = config.tokenAsset.split(":");
  return code && issuer ? new Asset(code, issuer) : null;
}
