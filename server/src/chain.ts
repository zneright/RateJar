// Thin, typed access to Soroban RPC.
//
// Reads use `rpc.Server.queryContract` (spec-driven simulation, no signing).
// Writes use `contract.Client` built from the on-chain spec, so native JS
// values (bigint, strings, objects for structs/enums) convert automatically.
// Every failure is rethrown as a ChainError carrying a decoded error name.

import { Keypair, StrKey, contract, encodeMuxedContractAddress, rpc, type xdr } from "@stellar/stellar-sdk";
import { config } from "./config.js";
import { db } from "./db.js";
import { decodeError, errorLabel, type DecodedError, type KnownContracts } from "./errorDecoder.js";

export const server = new rpc.Server(config.rpcUrl);

export class ChainError extends Error {
  constructor(
    readonly decoded: DecodedError,
    readonly method: string,
  ) {
    super(`${method} failed: ${errorLabel(decoded)} — ${decoded.message}`);
    this.name = "ChainError";
  }
}

export function knownContracts(): KnownContracts {
  const known: KnownContracts = {};
  if (config.contracts.vault) known[config.contracts.vault] = "rate_jar_vault";
  if (config.contracts.oracleGuard) known[config.contracts.oracleGuard] = "oracle_guard";
  if (config.contracts.token) known[config.contracts.token] = "token";
  if (config.contracts.pesoToken) known[config.contracts.pesoToken] = "token";
  // Every household vault runs the same rate_jar_vault code.
  for (const row of db.prepare("SELECT vault_id FROM households").all() as { vault_id: string }[]) {
    known[row.vault_id] = "rate_jar_vault";
  }
  return known;
}

export function decode(error: unknown): DecodedError {
  return decodeError(error, knownContracts());
}

/**
 * Decodes a failed simulation. RPC may send only `HostError: Error(Contract, #2)`
 * as text and the diagnostic events separately, so the events are written back
 * as log lines (newest first) for the decoder to see which contract failed.
 */
export function decodeSimulation(sim: { error: string; events?: xdr.DiagnosticEvent[] }): DecodedError {
  return decode([sim.error, ...contractErrorLines(sim.events ?? [])].join("\n"));
}

export function contractErrorLines(events: xdr.DiagnosticEvent[]): string[] {
  const lines: string[] = [];
  for (const { event } of events) {
    if (!event.contractId || event.body.type !== "v0") continue;
    for (const topic of event.body.v0.topics) {
      if (topic.type !== "scvError" || topic.error.type !== "sceContract") continue;
      const id = StrKey.encodeContract(Buffer.from(event.contractId.toString(), "hex"));
      lines.unshift(`contract:${id}, topics:[error, Error(Contract, #${topic.error.contractCode})]`);
    }
  }
  return lines;
}

export function txUrl(hash: string): string {
  return `${config.explorerBase}/tx/${hash}`;
}

export function contractUrl(id: string): string {
  return `${config.explorerBase}/contract/${id}`;
}

/** The CAP-84 `W...` deposit address of a jar: the vault muxed with the jar id. */
export function jarAddress(vaultId: string, jarId: number | bigint): string {
  return encodeMuxedContractAddress(vaultId, jarId.toString());
}

/** Read-only call (simulation). */
export async function query<T>(
  contractId: string,
  method: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  try {
    const { result } = await server.queryContract<T>(
      contractId,
      method,
      args,
      config.networkPassphrase,
    );
    return unwrapResult(result) as T;
  } catch (error) {
    throw new ChainError(decode(error), method);
  }
}

const clients = new Map<string, contract.Client>();

async function clientFor(contractId: string, signer: Keypair): Promise<contract.Client> {
  const key = `${contractId}:${signer.publicKey()}`;
  let client = clients.get(key);
  if (!client) {
    client = await contract.Client.from({
      contractId,
      rpcUrl: config.rpcUrl,
      networkPassphrase: config.networkPassphrase,
      publicKey: signer.publicKey(),
      ...contract.basicNodeSigner(signer, config.networkPassphrase),
    });
    clients.set(key, client);
  }
  return client;
}

export interface InvokeResult<T> {
  hash: string;
  url: string;
  result: T;
}

type ClientMethod = (args?: Record<string, unknown>) => Promise<contract.AssembledTransaction<unknown>>;

// One queue per source account: transactions from the same key are built and
// sent one at a time, so concurrent callers (keeper loop, sponsored household
// calls, demo actions) never reuse a sequence number.
const sourceQueues = new Map<string, Promise<unknown>>();
export function withSource<T>(publicKey: string, task: () => Promise<T>): Promise<T> {
  const run = (sourceQueues.get(publicKey) ?? Promise.resolve()).then(task, task);
  sourceQueues.set(publicKey, run.catch(() => undefined));
  return run;
}

const INVOKE_TIMEOUT_MS = 90_000;

/** Simulates, then signs and submits a contract call; waits for the result. */
export function invoke<T = unknown>(
  contractId: string,
  method: string,
  args: Record<string, unknown>,
  signer: Keypair,
  /** Other accounts whose `require_auth` the call needs (e.g. a second co-signer). */
  coSigners: Keypair[] = [],
): Promise<InvokeResult<T>> {
  const queued = Date.now();
  return withSource(signer.publicKey(), async () => {
    const started = Date.now();
    try {
      // Cap each call so one transaction that never resolves can't stall every
      // later call from the same key (the queue is strictly one at a time).
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ChainError({ name: "Timeout", source: "host", message: `${method} took over ${INVOKE_TIMEOUT_MS / 1000}s; Testnet may be busy, try again`, raw: "timeout" }, method)), INVOKE_TIMEOUT_MS);
      });
      try {
        return await Promise.race([invokeNow<T>(contractId, method, args, signer, coSigners), timeout]);
      } finally {
        clearTimeout(timer);
      }
    } finally {
      const waited = started - queued;
      const took = Date.now() - started;
      // A slow signer queue is the first thing to look at when a demo call hangs.
      if (waited + took > 20_000) console.warn(`[chain] ${method} on ${contractId.slice(0, 6)}… waited ${waited} ms in queue, ran ${took} ms`);
    }
  });
}

async function invokeNow<T>(
  contractId: string,
  method: string,
  args: Record<string, unknown>,
  signer: Keypair,
  coSigners: Keypair[],
): Promise<InvokeResult<T>> {
  try {
    const client = await clientFor(contractId, signer);
    const fn = (client as unknown as Record<string, ClientMethod>)[method];
    if (typeof fn !== "function") throw new Error(`Unknown contract method ${method}`);
    const tx = await fn.call(client, args);
    // Surface a failed simulation as the contract's own error; otherwise the
    // co-signer step below fails first with a generic "no auth entries" message.
    if (tx.simulation && rpc.Api.isSimulationError(tx.simulation)) {
      throw new ChainError(decodeSimulation(tx.simulation), method);
    }
    for (const coSigner of coSigners) {
      await tx.signAuthEntries({
        address: coSigner.publicKey(),
        signAuthEntry: contract.basicNodeSigner(coSigner, config.networkPassphrase).signAuthEntry,
      });
    }
    const sent = await tx.signAndSend();
    const hash = sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash ?? "";
    return { hash, url: txUrl(hash), result: unwrapResult(sent.result) as T };
  } catch (error) {
    if (error instanceof ChainError) throw error;
    throw new ChainError(decode(error), method);
  }
}

/** Simulates a write without submitting; returns the decoded outcome. */
export async function dryRun(
  contractId: string,
  method: string,
  args: Record<string, unknown>,
  signer: Keypair,
): Promise<{ ok: true; result: unknown } | { ok: false; error: DecodedError }> {
  try {
    const client = await clientFor(contractId, signer);
    const fn = (client as unknown as Record<string, ClientMethod>)[method];
    if (typeof fn !== "function") throw new Error(`Unknown contract method ${method}`);
    const tx = await fn.call(client, args);
    if (tx.simulation && rpc.Api.isSimulationError(tx.simulation)) {
      return { ok: false, error: decodeSimulation(tx.simulation) };
    }
    return { ok: true, result: unwrapResult(tx.result) };
  } catch (error) {
    return { ok: false, error: decode(error) };
  }
}

/** Contract methods that return Result<T, E> come back as Ok/Err wrappers. */
// Checked structurally: query and invoke paths may produce Ok/Err from
// different module instances, so instanceof alone is not reliable.
function unwrapResult(value: unknown): unknown {
  const wrapped = value as { isOk?: () => boolean; isErr?: () => boolean; unwrap?: () => unknown; unwrapErr?: () => unknown };
  if (value instanceof contract.Ok || (wrapped?.isOk?.() && typeof wrapped.unwrap === "function")) {
    return wrapped.unwrap!();
  }
  if (value instanceof contract.Err || (wrapped?.isErr?.() && typeof wrapped.unwrapErr === "function")) {
    const error = wrapped.unwrapErr!() as { message?: string } | undefined;
    throw new Error(error?.message ?? "Contract returned an error");
  }
  return value;
}
