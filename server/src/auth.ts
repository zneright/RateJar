// Sign-in: proves a browser controls an account, then issues a 24-hour session.
//
// - Quick test account (G...): the browser signs a random challenge message
//   with its Ed25519 key; the server checks the signature.
// - Passkey wallet (C...): the server asks the wallet to authorize a harmless
//   token call (approve 0 to the sponsor, never submitted). The passkey signs
//   that Soroban auth entry, and the server checks it by simulating the call
//   in enforce mode, so the smart account's own __check_auth verifies the
//   passkey signature. The entry's nonce comes from the server, so it can't
//   be replayed.
//
// Only the SHA-256 of a session token is stored.

import { createHash, randomBytes } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import {
  Address,
  BASE_FEE,
  Keypair,
  Operation,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import { server } from "./chain.js";
import { config } from "./config.js";
import { db, nowSeconds } from "./db.js";
import { loadKeypair } from "./signers.js";

export class AuthError extends Error {
  constructor(
    message: string,
    readonly status = 401,
  ) {
    super(message);
  }
}

export type AccountKind = "local" | "passkey";

const SESSION_SECONDS = 24 * 3600;
const CHALLENGE_SECONDS = 5 * 60;

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

export function accountKind(address: string): AccountKind {
  if (StrKey.isValidEd25519PublicKey(address)) return "local";
  if (StrKey.isValidContract(address)) return "passkey";
  throw new AuthError("Expected a G... account or a C... passkey wallet", 400);
}

function approveOp(wallet: string, auth: xdr.SorobanAuthorizationEntry[] = []) {
  return Operation.invokeHostFunction({
    func: xdr.HostFunction.hostFunctionTypeInvokeContract(
      new xdr.InvokeContractArgs({
        contractAddress: Address.fromString(config.contracts.token).toScAddress(),
        functionName: "approve",
        args: [
          Address.fromString(wallet).toScVal(),
          Address.fromString(loadKeypair(config.identities.keeper).publicKey()).toScVal(),
          nativeToScVal(0n, { type: "i128" }),
          nativeToScVal(0, { type: "u32" }),
        ],
      }),
    ),
    auth,
  });
}

async function simulateApprove(wallet: string, auth: xdr.SorobanAuthorizationEntry[], mode: "record" | "enforce") {
  const key = loadKeypair(config.identities.keeper);
  const source = await server.getAccount(key.publicKey());
  const tx = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: config.networkPassphrase })
    .addOperation(approveOp(wallet, auth))
    .setTimeout(60)
    .build();
  return server.simulateTransaction(tx, undefined, mode);
}

export async function createChallenge(address: string) {
  const kind = accountKind(address);
  const expiresAt = nowSeconds() + CHALLENGE_SECONDS;
  if (kind === "local") {
    const message = `RateJar sign-in (Stellar Testnet)\naccount: ${address}\nnonce: ${randomBytes(16).toString("hex")}\nexpires: ${expiresAt}`;
    db.prepare(
      "INSERT INTO auth_challenges (address, challenge, expires_at) VALUES (?, ?, ?) ON CONFLICT(address) DO UPDATE SET challenge = excluded.challenge, expires_at = excluded.expires_at",
    ).run(address, message, expiresAt);
    return { kind, message, expiresAt };
  }

  const sim = await simulateApprove(address, [], "record");
  if (rpc.Api.isSimulationError(sim)) throw new AuthError(`Could not prepare a passkey challenge: ${sim.error.slice(0, 160)}`, 502);
  const entry = sim.result?.auth?.[0];
  if (!entry) throw new AuthError("The wallet did not need to sign; is this a smart account?", 400);
  const latest = (await server.getLatestLedger()).sequence;
  const entryXdr = entry.toXdr("base64");
  db.prepare(
    "INSERT INTO auth_challenges (address, challenge, expires_at) VALUES (?, ?, ?) ON CONFLICT(address) DO UPDATE SET challenge = excluded.challenge, expires_at = excluded.expires_at",
  ).run(address, entryXdr, expiresAt);
  return { kind, entry: entryXdr, validUntil: latest + 60, expiresAt };
}

function takeChallenge(address: string): string {
  const row = db.prepare("SELECT challenge, expires_at FROM auth_challenges WHERE address = ?").get(address) as
    | { challenge: string; expires_at: number }
    | undefined;
  db.prepare("DELETE FROM auth_challenges WHERE address = ?").run(address);
  if (!row || row.expires_at < nowSeconds()) throw new AuthError("Sign-in challenge expired; try again");
  return row.challenge;
}

/** Checks the proof and returns a new session token. */
export async function verifyChallenge(address: string, proof: string) {
  const kind = accountKind(address);
  const challenge = takeChallenge(address);

  if (kind === "local") {
    const ok = Keypair.fromPublicKey(address).verify(Buffer.from(challenge), Buffer.from(proof, "base64"));
    if (!ok) throw new AuthError("Signature does not match this account");
  } else {
    let signed: xdr.SorobanAuthorizationEntry;
    try {
      signed = xdr.SorobanAuthorizationEntry.fromXdr(proof, "base64");
    } catch {
      throw new AuthError("Expected a signed auth entry", 400);
    }
    const asked = xdr.SorobanAuthorizationEntry.fromXdr(challenge, "base64");
    if (signed.rootInvocation.toXdr("base64") !== asked.rootInvocation.toXdr("base64")) {
      throw new AuthError("Signed entry is not the challenge");
    }
    const nonceOf = (e: xdr.SorobanAuthorizationEntry) =>
      e.credentials.type === "sorobanCredentialsAddress"
        ? e.credentials.address.nonce
        : e.credentials.type === "sorobanCredentialsAddressV2"
          ? e.credentials.addressV2.nonce
          : null;
    if (nonceOf(signed) === null || nonceOf(signed) !== nonceOf(asked)) throw new AuthError("Signed entry is not the challenge");
    const sim = await simulateApprove(address, [signed], "enforce");
    if (rpc.Api.isSimulationError(sim)) throw new AuthError("The passkey signature was not accepted by the wallet");
  }

  db.prepare("INSERT INTO accounts (address, kind, created_at) VALUES (?, ?, ?) ON CONFLICT(address) DO NOTHING").run(
    address,
    kind,
    nowSeconds(),
  );
  const token = randomBytes(32).toString("base64url");
  const expiresAt = nowSeconds() + SESSION_SECONDS;
  db.prepare("INSERT INTO sessions (token_hash, address, expires_at) VALUES (?, ?, ?)").run(sha256(token), address, expiresAt);
  db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(nowSeconds());
  return { token, expiresAt, address, kind };
}

export function endSession(token: string): void {
  db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha256(token));
}

function bearer(req: Request): string | null {
  const header = req.get("authorization") ?? "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : null;
}

export function sessionAddress(req: Request): string | null {
  const token = bearer(req);
  if (!token) return null;
  const row = db.prepare("SELECT address, expires_at FROM sessions WHERE token_hash = ?").get(sha256(token)) as
    | { address: string; expires_at: number }
    | undefined;
  return row && row.expires_at > nowSeconds() ? row.address : null;
}

/** Express guard: sets res.locals.address or answers 401. */
export function requireSession(req: Request, res: Response, next: NextFunction): void {
  const address = sessionAddress(req);
  if (!address) return void res.status(401).json({ error: "Sign in first" });
  res.locals.address = address;
  next();
}

export function bearerToken(req: Request): string | null {
  return bearer(req);
}
