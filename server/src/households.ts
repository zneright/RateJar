// Households (one vault per OFW sender, holding one or more families of jars),
// members, invites, profiles and the Testnet top-up. Names are the only personal detail and stay in this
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

/** Families per vault: the jars cover the vault's 8-jar limit between them. */
export const MAX_FAMILIES_PER_VAULT = 4;

interface FamilyRow {
  id: number;
  name: string;
}

function familiesOf(vaultId: string): FamilyRow[] {
  return db.prepare("SELECT id, name FROM families WHERE vault_id = ? ORDER BY id").all(vaultId) as FamilyRow[];
}

function familyJarMap(vaultId: string): Map<number, number> {
  const rows = db.prepare("SELECT jar_id, family_id FROM family_jars WHERE vault_id = ?").all(vaultId) as { jar_id: number; family_id: number }[];
  return new Map(rows.map((r) => [r.jar_id, r.family_id]));
}

function familyIn(vaultId: string, familyId: unknown): FamilyRow {
  const row = db.prepare("SELECT id, name FROM families WHERE vault_id = ? AND id = ?").get(vaultId, Number(familyId)) as FamilyRow | undefined;
  if (!row) throw new HouseholdError("Unknown family", 404);
  return row;
}

/**
 * One entry per family the person can see. The owner and co-signers see every
 * family in the vault; a family member sees only their own. Jars not yet
 * assigned to a family (made before families existed) belong to the first one.
 */
export function householdsFor(address: string) {
  const memberships = db
    .prepare(
      `SELECT h.vault_id AS vaultId, h.owner, h.created_at AS createdAt, m.role, m.family_id AS familyId, a.name AS ownerName
       FROM members m JOIN households h ON h.vault_id = m.vault_id
       LEFT JOIN accounts a ON a.address = h.owner
       WHERE m.address = ? ORDER BY m.joined_at`,
    )
    .all(address) as { vaultId: string; owner: string; createdAt: number; role: MemberRole; familyId: number | null; ownerName: string | null }[];

  return memberships.flatMap((m) => {
    const families = familiesOf(m.vaultId);
    const jarMap = familyJarMap(m.vaultId);
    const firstId = families[0]?.id;
    return families
      .filter((f) => m.familyId === null || f.id === m.familyId)
      .map((f) => ({
        vaultId: m.vaultId,
        familyId: f.id,
        name: f.name,
        owner: m.owner,
        ownerName: m.ownerName,
        role: m.role,
        createdAt: m.createdAt,
        jarIds: [...jarMap].filter(([, fam]) => fam === f.id).map(([jar]) => jar),
        /** Unassigned jars show in this family. */
        isDefault: f.id === firstId,
        assignedJarIds: [...jarMap.keys()],
        familyCount: families.length,
      }));
  });
}

/** The owner and co-signers, plus the members of one family (all, without one). */
export function members(vaultId: string, familyId?: number) {
  return db
    .prepare(
      `SELECT m.address, m.role, m.family_id AS familyId, m.joined_at AS joinedAt, COALESCE(a.name, '') AS name, COALESCE(a.kind, '') AS kind
       FROM members m LEFT JOIN accounts a ON a.address = m.address
       WHERE m.vault_id = ? AND (? IS NULL OR m.family_id IS NULL OR m.family_id = ?) ORDER BY m.joined_at`,
    )
    .all(vaultId, familyId ?? null, familyId ?? null) as { address: string; role: MemberRole; familyId: number | null; joinedAt: number; name: string; kind: string }[];
}

export function isHousehold(vaultId: string): boolean {
  return Boolean(db.prepare("SELECT 1 FROM households WHERE vault_id = ?").get(vaultId));
}

/** Deploys the OFW's vault with its first family. One vault per owner; more families go inside it. */
export async function createHousehold(owner: string, name: string) {
  const title = cleanName(name);
  const existing = db.prepare("SELECT vault_id FROM households WHERE owner = ?").get(owner) as { vault_id: string } | undefined;
  if (existing) return createFamily(existing.vault_id, owner, title);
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
  const family = db.prepare("INSERT INTO families (vault_id, name, created_at) VALUES (?, ?, ?)").run(vaultId, title, now);
  return { vaultId, familyId: Number(family.lastInsertRowid), name: title, deployTx: hash as string | null, deployUrl: txUrl(hash) as string | null };
}

/** Adds a family (a named group of jars) to the owner's existing vault. No deploy. */
export function createFamily(vaultId: string, by: string, name: unknown) {
  if (memberRole(vaultId, by) !== "ofw") throw new HouseholdError("Only the OFW sender can add a family", 403);
  const title = cleanName(name);
  const families = familiesOf(vaultId);
  if (families.length >= MAX_FAMILIES_PER_VAULT) {
    throw new HouseholdError(`You can have up to ${MAX_FAMILIES_PER_VAULT} families (they share the vault's 8 jars)`, 409);
  }
  if (families.some((f) => f.name.toLowerCase() === title.toLowerCase())) {
    throw new HouseholdError(`You already have a family called "${title}". Pick another name.`, 409);
  }
  const row = db.prepare("INSERT INTO families (vault_id, name, created_at) VALUES (?, ?, ?)").run(vaultId, title, nowSeconds());
  return { vaultId, familyId: Number(row.lastInsertRowid), name: title, deployTx: null, deployUrl: null };
}

/** Files a jar the owner just created under one of their families. */
export function assignJar(vaultId: string, by: string, familyId: unknown, jarId: unknown) {
  if (memberRole(vaultId, by) !== "ofw") throw new HouseholdError("Only the OFW sender can file jars", 403);
  const family = familyIn(vaultId, familyId);
  const jar = Number(jarId);
  if (!Number.isInteger(jar) || jar < 1 || jar > 64) throw new HouseholdError("jarId must be a jar number");
  db.prepare("INSERT OR REPLACE INTO family_jars (vault_id, jar_id, family_id) VALUES (?, ?, ?)").run(vaultId, jar, family.id);
  return { vaultId, familyId: family.id, jarId: jar };
}

export function createInvite(vaultId: string, by: string, role: unknown, familyId?: unknown) {
  if (memberRole(vaultId, by) !== "ofw") throw new HouseholdError("Only the OFW sender can invite people", 403);
  if (role !== "family" && role !== "cosigner") throw new HouseholdError("role must be family or cosigner");
  // Co-signers are registered on the vault itself, so they cover every family.
  const family = role === "family" ? familyIn(vaultId, familyId ?? familiesOf(vaultId)[0]?.id) : null;
  const token = randomBytes(18).toString("base64url");
  const expiresAt = nowSeconds() + INVITE_SECONDS;
  db.prepare("INSERT INTO invites (token_hash, vault_id, role, created_by, expires_at, family_id) VALUES (?, ?, ?, ?, ?, ?)").run(
    sha256(token),
    vaultId,
    role,
    by,
    expiresAt,
    family?.id ?? null,
  );
  return { token, path: `/join/${token}`, role, expiresAt };
}

interface InviteRow {
  token_hash: string;
  vault_id: string;
  role: MemberRole;
  family_id: number | null;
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
  const family = row.family_id === null ? null : (db.prepare("SELECT name FROM families WHERE id = ?").get(row.family_id) as { name: string } | undefined);
  const householdName = family?.name ?? (owner?.name ? `${owner.name}'s families` : house.name);
  return { householdName, ownerName: owner?.name || null, role: row.role, state, expiresAt: row.expires_at };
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
  db.prepare("INSERT INTO members (vault_id, address, role, joined_at, family_id) VALUES (?, ?, ?, ?, ?)").run(
    row.vault_id,
    address,
    row.role,
    now,
    row.family_id,
  );
  return householdsFor(address).find((h) => h.vaultId === row.vault_id && (row.family_id === null || h.familyId === row.family_id))!;
}

// ----- Testnet faucet ---------------------------------------------------------

const MAX_TOPUP = 500;
const FAUCET_COOLDOWN = 2 * 60;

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
 * Funds a new account: Friendbot XLM for a G... account, then test TUSDC
 * minted by the test issuer. A G... account needs trustlines first (TUSDC,
 * and TPHP to claim pesos from jars), which only its owner can sign; the
 * response says so and the browser adds them.
 */
/** Testnet top-up ("Add money"): 1 to 500 test dollars per request. */
export async function fund(address: string, amount: unknown = 100) {
  const dollars = Number(amount);
  if (!Number.isInteger(dollars) || dollars < 1 || dollars > MAX_TOPUP) throw new HouseholdError(`Add 1 to ${MAX_TOPUP} test dollars at a time`);
  const units = BigInt(dollars) * 10_000_000n;
  if (config.tokenMode !== "test" || !config.tokenAsset) {
    throw new HouseholdError("This deployment uses Circle Testnet USDC: get some at https://faucet.circle.com", 400);
  }
  const recent = db
    .prepare("SELECT 1 FROM faucet_log WHERE address = ? AND created_at > ?")
    .get(address, nowSeconds() - FAUCET_COOLDOWN);
  if (recent) throw new HouseholdError("You added money in the last 2 minutes. Try again shortly.", 429);

  const isAccount = StrKey.isValidEd25519PublicKey(address);
  const friendbot = isAccount ? await ensureAccount(address) : false;

  try {
    const hash = await mintTest(address, units);
    db.prepare("INSERT INTO faucet_log (address, created_at) VALUES (?, ?)").run(address, nowSeconds());
    return { friendbot, minted: units.toString(), hash, url: txUrl(hash) };
  } catch (error) {
    const text = error instanceof ChainError ? `${error.decoded.name} ${error.decoded.message}` : String(error);
    if (isAccount && /trustline|TrustlineMissing|#13/i.test(text)) {
      // Trust both test tokens at once: dollars to send, pesos to claim from jars.
      const assets = [config.tokenAsset, config.pesoAsset].filter(Boolean);
      return { friendbot, needsTrustline: true, asset: config.tokenAsset, assets };
    }
    throw error;
  }
}

function mintTest(to: string, units: bigint): Promise<string> {
  const issuer = loadKeypair(config.identities.testIssuer);
  return withSource(issuer.publicKey(), () => mintNow(to, issuer, units));
}

async function mintNow(to: string, issuer: Keypair, units: bigint): Promise<string> {
  const source = await server.getAccount(issuer.publicKey());
  const op = Operation.invokeContractFunction({
    contract: config.contracts.token,
    function: "mint",
    args: [Address.fromString(to).toScVal(), nativeToScVal(units, { type: "i128" })],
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
