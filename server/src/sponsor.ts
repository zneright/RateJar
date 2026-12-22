// User-signed, fee-sponsored vault calls.
//
// The server builds each call with its own key as the transaction source, so
// it pays the network fee (Testnet). Simulation records which addresses must
// authorize the call; each of those users signs only their own Soroban auth
// entry in the browser (their key or passkey never reaches the server). When
// every entry is signed, the server re-simulates in enforce mode, so a bad or
// missing signature fails here, then submits.
//
// The server cannot forge a user's authorization. It can only decline to
// submit. 2-of-2 co-signer approvals use the same flow: the request waits
// until the second co-signer adds their signature.

import { randomBytes } from "node:crypto";
import {
  Address,
  BASE_FEE,
  Operation,
  TransactionBuilder,
  contract,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { ChainError, decode, decodeSimulation, server, txUrl, withSource } from "./chain.js";
import { config } from "./config.js";
import { db, nowSeconds } from "./db.js";
import { loadKeypair } from "./signers.js";
import { invalidateSnapshot } from "./vaultState.js";
import { ensurePesoAllowance, fxPartnerAddress } from "./fxPartner.js";

export class SponsorError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

interface RequestRow {
  id: string;
  vault_id: string;
  method: string;
  summary: string;
  op_xdr: string;
  needs: string;
  signed: string;
  valid_until: number;
  created_by: string;
  created_at: number;
  status: string;
  tx_hash: string | null;
  error: string | null;
}

export interface SigningRequest {
  id: string;
  vaultId: string;
  method: string;
  summary: string;
  /** Unsigned auth entries (base64 XDR) by the address that must sign them. */
  entries: { address: string; xdr: string; signed: boolean }[];
  validUntil: number;
  createdBy: string;
  createdAt: number;
  status: string;
  txHash: string | null;
  url: string | null;
  error: string | null;
}

export interface SubmitResult {
  hash: string;
  url: string;
  result: unknown;
}

const sponsor = () => loadKeypair(config.identities.keeper);

function addressCredentials(entry: xdr.SorobanAuthorizationEntry): xdr.SorobanAddressCredentials | null {
  const creds = entry.credentials;
  switch (creds.type) {
    case "sorobanCredentialsSourceAccount":
      return null;
    case "sorobanCredentialsAddress":
      return creds.address;
    case "sorobanCredentialsAddressV2":
      return creds.addressV2;
    default:
      return creds.addressWithDelegates.addressCredentials;
  }
}

function entryAddress(entry: xdr.SorobanAuthorizationEntry): string | null {
  const creds = addressCredentials(entry);
  return creds ? Address.fromScAddress(creds.address).toString() : null;
}

function entryNonce(entry: xdr.SorobanAuthorizationEntry): string {
  return String(addressCredentials(entry)?.nonce ?? "");
}

function invocationXdr(entry: xdr.SorobanAuthorizationEntry): string {
  return entry.rootInvocation.toXdr("base64");
}

/** Stored form of the invokeHostFunction op: its host function and auth entries. */
interface StoredOp {
  func: string;
  auth: string[];
}

function parseOp(raw: string): { func: xdr.HostFunction; auth: xdr.SorobanAuthorizationEntry[] } {
  const stored = JSON.parse(raw) as StoredOp;
  return {
    func: xdr.HostFunction.fromXdr(stored.func, "base64"),
    auth: stored.auth.map((a) => xdr.SorobanAuthorizationEntry.fromXdr(a, "base64")),
  };
}

function toRequest(row: RequestRow): SigningRequest {
  const { auth } = parseOp(row.op_xdr);
  const signed = JSON.parse(row.signed) as Record<string, string>;
  const entries = auth.flatMap((entry) => {
    const address = entryAddress(entry);
    return address ? [{ address, xdr: entry.toXdr("base64"), signed: Boolean(signed[address]) }] : [];
  });
  return {
    id: row.id,
    vaultId: row.vault_id,
    method: row.method,
    summary: row.summary,
    entries,
    validUntil: row.valid_until,
    createdBy: row.created_by,
    createdAt: row.created_at,
    status: row.status,
    txHash: row.tx_hash,
    url: row.tx_hash ? txUrl(row.tx_hash) : null,
    error: row.error,
  };
}

function load(id: string): RequestRow {
  const row = db.prepare("SELECT * FROM signing_requests WHERE id = ?").get(id) as RequestRow | undefined;
  if (!row) throw new SponsorError("Unknown signing request", 404);
  return row;
}

export function getRequest(id: string): SigningRequest {
  return toRequest(load(id));
}

const clients = new Map<string, contract.Client>();

async function clientFor(contractId: string): Promise<contract.Client> {
  let client = clients.get(contractId);
  if (!client) {
    const key = sponsor();
    client = await contract.Client.from({
      contractId,
      rpcUrl: config.rpcUrl,
      networkPassphrase: config.networkPassphrase,
      publicKey: key.publicKey(),
      ...contract.basicNodeSigner(key, config.networkPassphrase),
    });
    clients.set(contractId, client);
  }
  return client;
}

type ClientMethod = (args?: Record<string, unknown>) => Promise<contract.AssembledTransaction<unknown>>;

/**
 * Simulates a vault call with the sponsor as source and records the auth
 * entries users must sign. A call nobody needs to sign is submitted at once.
 */
export async function prepare(input: {
  vaultId: string;
  /** Contract to call; the vault unless given (cash-out calls the peso token). */
  contractId?: string;
  method: string;
  fn: string;
  args: Record<string, unknown>;
  summary: string;
  createdBy: string;
  /** Post-quantum guardians the caller holds the ML-DSA key for (they sign too). */
  guardians?: string[];
  /** Ledgers the signatures stay valid: longer when a second person must sign. */
  ttlLedgers: number;
}): Promise<SigningRequest | (SubmitResult & { submitted: true })> {
  const client = await clientFor(input.contractId ?? input.vaultId);
  const call = (client as unknown as Record<string, ClientMethod>)[input.fn];
  if (typeof call !== "function") throw new SponsorError(`Unknown contract method ${input.fn}`);

  let tx: contract.AssembledTransaction<unknown>;
  try {
    tx = await call.call(client, input.args);
  } catch (error) {
    throw new ChainError(decode(error), input.fn);
  }
  if (tx.simulation && rpc.Api.isSimulationError(tx.simulation)) {
    throw new ChainError(decodeSimulation(tx.simulation), input.fn);
  }

  const built = tx.built!.operations[0] as unknown as { func: xdr.HostFunction; auth?: xdr.SorobanAuthorizationEntry[] };
  const auth = built.auth ?? [];
  const needs = [...new Set(auth.map(entryAddress).filter((a): a is string => a !== null))];
  // Only queue what the caller can sign themselves. The one exception is a
  // 2-of-2 co-signer approval, where the caller signs first and the other
  // registered co-signer adds theirs.
  if (needs.length > 0 && !needs.includes(input.createdBy)) {
    throw new SponsorError("This action has to be signed by someone else (for example, the jar's payout person)", 403);
  }
  const mine = new Set([input.createdBy, ...(input.guardians ?? [])]);
  if (needs.some((a) => !mine.has(a)) && input.fn !== "approve_override") {
    throw new SponsorError("This action needs another person's signature", 403);
  }
  const latest = (await server.getLatestLedger()).sequence;

  if (needs.length === 0) {
    const sent = await submitOp(Operation.invokeHostFunction({ func: built.func, auth }), input.fn, input.vaultId);
    return { ...sent, submitted: true };
  }

  const id = randomBytes(12).toString("base64url");
  db.prepare(
    `INSERT INTO signing_requests (id, vault_id, method, summary, op_xdr, needs, valid_until, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.vaultId,
    input.contractId ? input.method : input.fn,
    input.summary,
    JSON.stringify({ func: built.func.toXdr("base64"), auth: auth.map((a) => a.toXdr("base64")) } satisfies StoredOp),
    JSON.stringify(needs),
    latest + input.ttlLedgers,
    input.createdBy,
    nowSeconds(),
  );
  return getRequest(id);
}

/**
 * Adds one user's signed auth entry. The entry must be the same invocation
 * and nonce the server asked for, signed for that user's address. Submits
 * once every required address has signed.
 */
export async function addSignature(
  id: string,
  signer: string,
  signedXdr: string,
): Promise<{ request: SigningRequest; result?: SubmitResult }> {
  const row = load(id);
  if (row.status !== "pending") throw new SponsorError(`This request is already ${row.status}`, 409);
  const needs = JSON.parse(row.needs) as string[];
  if (!needs.includes(signer)) throw new SponsorError("Your signature is not needed for this request", 403);

  const stored = parseOp(row.op_xdr);
  const unsigned = stored.auth.find((entry) => entryAddress(entry) === signer)!;

  let signed: xdr.SorobanAuthorizationEntry;
  try {
    signed = xdr.SorobanAuthorizationEntry.fromXdr(signedXdr, "base64");
  } catch {
    throw new SponsorError("Signature must be a base64 SorobanAuthorizationEntry");
  }
  if (
    entryAddress(signed) !== signer ||
    entryNonce(signed) !== entryNonce(unsigned) ||
    invocationXdr(signed) !== invocationXdr(unsigned)
  ) {
    throw new SponsorError("Signed entry does not match this request", 422);
  }

  const signatures = { ...(JSON.parse(row.signed) as Record<string, string>), [signer]: signedXdr };
  db.prepare("UPDATE signing_requests SET signed = ? WHERE id = ?").run(JSON.stringify(signatures), id);

  if (!needs.every((address) => signatures[address])) return { request: getRequest(id) };

  // Everyone signed: swap the signed entries in and submit.
  const auth = stored.auth.map((entry) => {
    const address = entryAddress(entry);
    return address && signatures[address] ? xdr.SorobanAuthorizationEntry.fromXdr(signatures[address]!, "base64") : entry;
  });
  const finalOp = Operation.invokeHostFunction({ func: stored.func, auth });
  try {
    const result = await submitOp(finalOp, row.method, row.vault_id);
    db.prepare("UPDATE signing_requests SET status = 'submitted', tx_hash = ? WHERE id = ?").run(result.hash, id);
    return { request: getRequest(id), result };
  } catch (error) {
    const message = error instanceof ChainError ? error.message : String(error);
    db.prepare("UPDATE signing_requests SET status = 'failed', error = ? WHERE id = ?").run(message.slice(0, 500), id);
    throw error;
  }
}

/** The caller's finished cash-outs, newest first (the hand-off is on-chain; the payout is simulated). */
export function cashOutsOf(address: string): { summary: string; hash: string; url: string; createdAt: number }[] {
  const rows = db
    .prepare(
      "SELECT summary, tx_hash, created_at FROM signing_requests WHERE created_by = ? AND method = 'cash_out' AND status = 'submitted' ORDER BY created_at DESC LIMIT 10",
    )
    .all(address) as { summary: string; tx_hash: string; created_at: number }[];
  return rows.map((r) => ({ summary: r.summary, hash: r.tx_hash, url: txUrl(r.tx_hash), createdAt: r.created_at }));
}

/** Requests in a vault that still wait for `address` to sign. */
export function pendingFor(vaultId: string, address: string): SigningRequest[] {
  const rows = db
    .prepare("SELECT * FROM signing_requests WHERE vault_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 20")
    .all(vaultId) as RequestRow[];
  return rows
    .filter((row) => (JSON.parse(row.needs) as string[]).includes(address) && !(JSON.parse(row.signed) as Record<string, string>)[address])
    .map(toRequest);
}

// The sponsor key pays for many households' transactions; send them one at a
// time so two requests never build on the same account sequence number.
export function withSponsor<T>(task: () => Promise<T>): Promise<T> {
  return withSource(sponsor().publicKey(), task);
}

const isBadSeq = (value: unknown) => /bad_seq|badseq/i.test(JSON.stringify(value ?? ""));

/** Builds, re-simulates in enforce mode, signs as sponsor and submits one operation. */
function submitOp(op: xdr.Operation, method: string, vaultId: string): Promise<SubmitResult> {
  return withSponsor(async () => {
    // The keeper loop shares this key, so a sequence clash is still possible:
    // a tx rejected for its sequence was never applied, so rebuild and resend.
    for (let attempt = 1; ; attempt++) {
      try {
        return await submitOnce(op, method, vaultId);
      } catch (error) {
        if (attempt >= 3 || !isBadSeq(error instanceof ChainError ? error.decoded : error)) throw error;
      }
    }
  });
}

async function submitOnce(op: xdr.Operation, method: string, vaultId: string): Promise<SubmitResult> {
  const key = sponsor();
  const source = await server.getAccount(key.publicKey());
  let tx = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: config.networkPassphrase })
    .addOperation(op)
    .setTimeout(120)
    .build();
  const sim = await server.simulateTransaction(tx, undefined, "enforce");
  if (rpc.Api.isSimulationError(sim)) throw new ChainError(decodeSimulation(sim), method);
  tx = rpc.assembleTransaction(tx, sim).build();
  tx.sign(key);

  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") throw new ChainError(decode(sent.errorResult ?? sent), method);
  // A busy Testnet can drop a transaction it accepted. Re-broadcasting the same
  // signed envelope is safe (one hash, applied at most once), so retry a few times.
  let final = await server.pollTransaction(sent.hash, { attempts: 25 });
  for (let retry = 0; retry < 3 && final.status === rpc.Api.GetTransactionStatus.NOT_FOUND; retry++) {
    const again = await server.sendTransaction(tx);
    if (again.status === "ERROR") throw new ChainError(decode(again.errorResult ?? again), method);
    final = await server.pollTransaction(sent.hash, { attempts: 20 });
  }
  invalidateSnapshot(vaultId);
  if (final.status === rpc.Api.GetTransactionStatus.NOT_FOUND) {
    throw new SponsorError(
      `Testnet is busy and hasn't included this transaction yet (${sent.hash.slice(0, 12)}…). It expires within 2 minutes if it doesn't land; check Stellar Expert before trying again.`,
      504,
    );
  }
  if (final.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new ChainError(decode(final), method);
  }
  const value = final.returnValue ? scValToNative(final.returnValue) : null;
  return { hash: sent.hash, url: txUrl(sent.hash), result: typeof value === "bigint" ? value.toString() : value };
}

/**
 * Deploys a CAP-87 pq_guardian bound to one vault and one ML-DSA-65 public key.
 * The sponsor pays; the key is public, so nobody needs to sign.
 */
export function deployGuardian(vaultId: string, publicKey: Buffer) {
  return withSponsor(() => deployGuardianNow(vaultId, publicKey));
}

async function deployGuardianNow(vaultId: string, publicKey: Buffer): Promise<{ guardianId: string; hash: string }> {
  if (!config.guardianWasmHash) throw new SponsorError("No pq_guardian WASM hash configured (run the deploy script)", 503);
  const key = sponsor();
  const tx = await contract.Client.deploy(
    { vault: vaultId, public_key: publicKey },
    {
      wasmHash: config.guardianWasmHash,
      rpcUrl: config.rpcUrl,
      networkPassphrase: config.networkPassphrase,
      publicKey: key.publicKey(),
      ...contract.basicNodeSigner(key, config.networkPassphrase),
    },
  );
  try {
    const sent = await tx.signAndSend();
    const client = sent.result as unknown as contract.Client;
    const hash = sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash ?? "";
    return { guardianId: client.options.contractId, hash };
  } catch (error) {
    throw new ChainError(decode(error), "deploy_guardian");
  }
}

/** Deploys a new rate_jar_vault for a household; the sponsor pays, the owner needs no signature. */
export async function deployVault(owner: string) {
  const deployed = await withSponsor(() => deployVaultNow(owner));
  // Let the new vault draw pesos from the FX partner at settlement.
  await ensurePesoAllowance(deployed.vaultId, true).catch((error) =>
    console.warn(`[fx] allowance for ${deployed.vaultId.slice(0, 6)}… failed; the keeper retries: ${String(error).slice(0, 160)}`),
  );
  return deployed;
}

async function deployVaultNow(owner: string): Promise<{ vaultId: string; hash: string }> {
  if (!config.vaultWasmHash) throw new SponsorError("No vault WASM hash configured (run the deploy script)", 503);
  const key = sponsor();
  const fxPartner = fxPartnerAddress();
  if (!config.contracts.pesoToken || !fxPartner) throw new SponsorError("No peso token configured (run the deploy script)", 503);
  const tx = await contract.Client.deploy(
    {
      owner,
      token: config.contracts.token,
      peso_token: config.contracts.pesoToken,
      fx_partner: fxPartner,
      oracle_guard: config.contracts.oracleGuard,
      receipt_recorder: key.publicKey(),
    },
    {
      wasmHash: config.vaultWasmHash,
      rpcUrl: config.rpcUrl,
      networkPassphrase: config.networkPassphrase,
      publicKey: key.publicKey(),
      ...contract.basicNodeSigner(key, config.networkPassphrase),
    },
  );
  try {
    const sent = await tx.signAndSend();
    const client = sent.result as unknown as contract.Client;
    const hash = sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash ?? "";
    return { vaultId: client.options.contractId, hash };
  } catch (error) {
    throw new ChainError(decode(error), "deploy");
  }
}
