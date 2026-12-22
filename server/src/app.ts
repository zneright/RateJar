// HTTP API.
//
// Public:      /api/health, /api/config, /api/fx/*, /api/attestations/:hash,
//              /api/receipts (read), /api/merchant/links/:token, /api/merchant/upload/:token
// Admin token: creating merchant links, crypto-shred, keeper runs (when ADMIN_API_TOKEN is set)
// Demo only:   /api/demo/* (ENABLE_DEMO_CONTROLS=true; every result is flagged simulated)

import { existsSync } from "node:fs";
import { join } from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import { ChainError, contractUrl, jarAddress, query } from "./chain.js";
import { config, contractsConfigured } from "./config.js";
import { AttestationInputError, createAttestation, getAttestation } from "./attestations.js";
import { nowSeconds } from "./db.js";
import { recentKeeperLog, runKeeperCycle, status } from "./keeper.js";
import { createLink, describeLink, uploadWithLink } from "./merchant.js";
import {
  demoMode,
  formatRate,
  latestQuotes,
  quoteHistory,
  runRelayCycle,
  setDemoMode,
  setFixedRate,
  toScaled,
  type DemoMode,
} from "./oracleRelay.js";
import {
  ReceiptError,
  getReceipt,
  isCategory,
  listReceipts,
  readCiphertext,
  setOnchainTx,
  sha256Hex,
  shredReceipt,
  storeReceipt,
  toggleTamper,
  type Role,
} from "./receipts.js";
import { MissingKeyError } from "./signers.js";
import { blobs } from "./storage.js";
import { DemoActionError, demoRoleAddresses, isDemoRole, runDemoAction } from "./demoActions.js";
import { invalidateSnapshot, onchainReceipt, vaultSnapshot } from "./vaultState.js";
import { dryRun, invoke as invokeContract } from "./chain.js";
import { loadKeypair as loadKey } from "./signers.js";
import { createGuardian, guardianInfo, guardiansOwnedBy } from "./pqLock.js";
import { AuthError, bearerToken, createChallenge, endSession, requireSession, sessionAddress, verifyChallenge } from "./auth.js";
import {
  HouseholdError,
  acceptInvite,
  createHousehold,
  createInvite,
  describeInvite,
  ensureAccount,
  fund,
  getAccount,
  householdsFor,
  MAX_FAMILIES_PER_VAULT,
  assignJar,
  createFamily,
  isHousehold,
  memberRole,
  members,
  setName,
} from "./households.js";
import { RelayerError, forwardToRelayer } from "./relayer.js";
import { SponsorError, addSignature, cashOutsOf, getRequest, pendingFor, prepare } from "./sponsor.js";
import { VaultCallError, buildVaultCall } from "./vaultCalls.js";

const HASH = /^[0-9a-f]{64}$/;

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!config.adminApiToken || req.get("x-admin-token") === config.adminApiToken) return next();
  res.status(401).json({ error: "Admin token required" });
}

function requireDemo(_req: Request, res: Response, next: NextFunction): void {
  if (config.enableDemoControls) return next();
  res.status(403).json({ error: "Demo controls are disabled (ENABLE_DEMO_CONTROLS=false)" });
}

function hashParam(req: Request): string {
  const hash = String(req.params.hash ?? "").toLowerCase();
  if (!HASH.test(hash)) throw new ReceiptError("Expected a SHA-256 hex digest");
  return hash;
}

const CONTRACT = /^C[A-Z2-7]{55}$/;

/** The vault a request is about: ?vault= or body.vault, else the demo vault. */
function vaultOf(req: Request): string {
  const raw = String(req.query.vault ?? (req.body as Record<string, unknown> | undefined)?.vault ?? "");
  if (!raw) return config.contracts.vault;
  if (!CONTRACT.test(raw)) throw new HouseholdError("vault must be a C... contract id");
  if (raw !== config.contracts.vault && !isHousehold(raw)) throw new HouseholdError("Unknown household vault", 404);
  return raw;
}

/** Household vaults need a signed-in member; the demo vault keeps its old rules. */
function requireMemberOf(req: Request, res: Response, vaultId: string): string | null {
  if (vaultId === config.contracts.vault) return null;
  const address = sessionAddress(req);
  if (!address) throw new AuthError("Sign in first");
  if (!memberRole(vaultId, address)) throw new AuthError("You are not in this household", 403);
  res.locals.address = address;
  return address;
}

/** JSON-safe: bigint -> string. */
function json(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
}

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "64kb" }));

  // Same-origin in production (Vite proxies /api in dev); allow local dev origins.
  app.use((req, res, next) => {
    const origin = req.get("origin");
    if (origin && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)) {
      res.set("Access-Control-Allow-Origin", origin);
      res.set("Access-Control-Allow-Headers", "content-type, authorization, x-admin-token, x-receipt-sha256");
      res.set("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
    }
    if (req.method === "OPTIONS") return void res.sendStatus(204);
    next();
  });

  const raw = express.raw({ type: "application/octet-stream", limit: config.maxBlobBytes });

  // ----- Status -------------------------------------------------------------

  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      time: nowSeconds(),
      network: "testnet",
      contractsConfigured: contractsConfigured(),
      storage: blobs.driver,
      demoControls: config.enableDemoControls,
      demoFxMode: demoMode(),
      relay: status.relay,
      keeper: status.keeper,
    });
  });

  // ----- Passkey relayer pass-through (CORS-safe; see relayer.ts) -------------------

  app.post("/api/relayer", async (req, res) => {
    const forwarded = String(req.headers["x-forwarded-for"] ?? "").split(",")[0]?.trim();
    const client = forwarded || req.ip || "unknown";
    try {
      const { status, json } = await forwardToRelayer(client, req.body);
      res.status(status).json(json);
    } catch (error) {
      if (error instanceof RelayerError) return void res.status(error.status).json({ success: false, error: error.message });
      res.status(502).json({ success: false, error: "The fee relayer did not answer. Try again in a moment." });
    }
  });

  app.get("/api/config", (_req, res) => {
    const { oracleGuard, vault, token } = config.contracts;
    res.json({
      network: "testnet",
      rpcUrl: config.rpcUrl,
      networkPassphrase: config.networkPassphrase,
      explorerBase: config.explorerBase,
      tokenMode: config.tokenMode,
      tokenAsset: config.tokenAsset || null,
      pesoAsset: config.pesoAsset || null,
      // Simulated cash-out partner: recipients send it pesos and it "pays out" to GCash/bank.
      cashOutPartner: config.fxPartner || null,
      householdsEnabled: Boolean(config.vaultWasmHash),
      maxFamilies: MAX_FAMILIES_PER_VAULT,
      demoControls: config.enableDemoControls,
      contracts: {
        oracleGuard: oracleGuard && { id: oracleGuard, url: contractUrl(oracleGuard) },
        vault: vault && { id: vault, url: contractUrl(vault) },
        token: token && { id: token, url: contractUrl(token) },
        pesoToken: config.contracts.pesoToken ? { id: config.contracts.pesoToken, url: contractUrl(config.contracts.pesoToken) } : null,
      },
      jarAddresses: vault ? [1, 2, 3, 4].map((id) => ({ jarId: id, address: jarAddress(vault, id) })) : [],
    });
  });

  // ----- FX -------------------------------------------------------------------

  app.get("/api/fx/current", async (_req, res) => {
    const quotes = latestQuotes();
    const rates = quotes.filter((q) => !q.simulated).map((q) => q.rate).sort((a, b) => (a < b ? -1 : 1));
    const median =
      rates.length === 0
        ? null
        : rates.length % 2
          ? rates[(rates.length - 1) / 2]!
          : (rates[0]! + rates[1]!) / 2n;
    let onChain: unknown = null;
    if (contractsConfigured()) {
      onChain = await query(config.contracts.oracleGuard, "last_accepted").catch(() => null);
    }
    res.json(
      json({
        demoMode: demoMode(),
        relays: quotes.map((q) => ({
          source: q.source,
          provider: q.provider,
          rate: q.rate,
          display: formatRate(q.rate),
          observedAt: q.observedAt,
          simulated: q.simulated,
        })),
        offChainMedian: median === null ? null : { rate: median, display: formatRate(median) },
        onChainLastAccepted: onChain,
        reflector: { contractId: "CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W", phpListed: false },
      }),
    );
  });

  app.get("/api/fx/history", (req, res) => {
    const hours = Math.min(Math.max(Number(req.query.hours ?? 24), 1), 24 * 30);
    res.json({ points: quoteHistory(nowSeconds() - hours * 3600) });
  });

  // ----- Live vault state ------------------------------------------------------

  app.get("/api/state", async (req, res) => {
    const snapshot = await vaultSnapshot(req.query.fresh === "1", vaultOf(req));
    if (!snapshot) return void res.status(503).json({ error: "Contracts not configured" });
    res.json(snapshot);
  });

  app.get("/api/chain/receipt/:hash", async (req, res) => {
    res.json({ record: await onchainReceipt(hashParam(req), vaultOf(req)) });
  });

  /** Permissionless trigger: anyone may fire a valid order; the keeper pays the fee. */
  app.post("/api/orders/:id/trigger", async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) return void res.status(400).json({ error: "Invalid order id" });
    const vaultId = vaultOf(req);
    const keeper = loadKey(config.identities.keeper);
    const args = { order_id: BigInt(id) };
    const sim = await dryRun(vaultId, "trigger_order", args, keeper);
    if (!sim.ok) return void res.status(422).json({ error: sim.error.message, decoded: sim.error });
    const sent = await invokeContract<{ tag: string }>(vaultId, "trigger_order", args, keeper);
    invalidateSnapshot(vaultId);
    res.json({ hash: sent.hash, url: sent.url, outcome: sent.result?.tag ?? null });
  });

  // ----- Attestations ----------------------------------------------------------

  app.post("/api/attestations", (req, res) => {
    const body = req.body as Record<string, unknown>;
    const attestation = createAttestation({
      partnerId: String(body.partnerId ?? ""),
      senderHash: String(body.senderHash ?? "").toLowerCase(),
      recipientHash: String(body.recipientHash ?? "").toLowerCase(),
      amountUsdc: String(body.amountUsdc ?? ""),
    });
    res.status(201).json(attestation);
  });

  app.get("/api/attestations/:hash", (req, res) => {
    const attestation = getAttestation(hashParam(req));
    if (!attestation) return void res.status(404).json({ error: "Unknown attestation" });
    res.json(attestation);
  });

  // ----- Receipts -------------------------------------------------------------

  app.post("/api/receipts", raw, async (req, res) => {
    const category = String(req.query.category ?? "");
    const role = String(req.query.role ?? "Family");
    if (!isCategory(category)) throw new ReceiptError("Unknown category");
    if (role !== "Family") throw new ReceiptError("Merchant receipts use /api/merchant/upload/:token");
    if (!(req.body instanceof Buffer)) throw new ReceiptError("Send ciphertext as application/octet-stream");
    const vaultId = vaultOf(req);
    requireMemberOf(req, res, vaultId);
    const receipt = await storeReceipt({
      ciphertext: new Uint8Array(req.body),
      vaultId,
      jarId: Number(req.query.jarId),
      category,
      role: role as Role,
      amountHint: String(req.query.amountHint ?? "0"),
      replacesHash: req.query.replacesHash ? String(req.query.replacesHash).toLowerCase() : undefined,
      declaredHash: req.get("x-receipt-sha256")?.toLowerCase(),
    });
    res.status(201).json(receipt);
  });

  app.get("/api/receipts", (req, res) => {
    const jarId = req.query.jarId ? Number(req.query.jarId) : undefined;
    const category = isCategory(req.query.category) ? req.query.category : undefined;
    const vaultId = vaultOf(req);
    requireMemberOf(req, res, vaultId);
    res.json({ receipts: listReceipts({ vaultId, jarId, category }) });
  });

  app.get("/api/receipts/:hash", (req, res) => {
    const receipt = getReceipt(hashParam(req));
    if (!receipt) return void res.status(404).json({ error: "Unknown receipt" });
    res.json(receipt);
  });

  app.get("/api/receipts/:hash/blob", async (req, res) => {
    const bytes = await readCiphertext(hashParam(req));
    if (!bytes) return void res.status(404).json({ error: "Ciphertext not found or shredded" });
    res.type("application/octet-stream").set("Cache-Control", "no-store").send(Buffer.from(bytes));
  });

  /** The browser records Family receipts with the family wallet, then reports the tx. */
  app.patch("/api/receipts/:hash/onchain", (req, res) => {
    const hash = hashParam(req);
    const txHash = String((req.body as Record<string, unknown>).txHash ?? "");
    if (!HASH.test(txHash)) throw new ReceiptError("txHash must be a transaction hash");
    const receipt = getReceipt(hash);
    if (!receipt) return void res.status(404).json({ error: "Unknown receipt" });
    requireMemberOf(req, res, receipt.vault_id ?? config.contracts.vault);
    setOnchainTx(hash, txHash);
    res.json(getReceipt(hash));
  });

  app.delete("/api/receipts/:hash", async (req, res, next) => {
    const hash = hashParam(req);
    const vaultId = getReceipt(hash)?.vault_id ?? config.contracts.vault;
    if (vaultId === config.contracts.vault) {
      // Demo vault: admin token, as before.
      return requireAdmin(req, res, async () => {
        try {
          await shredReceipt(hash);
          res.json({ shredded: true });
        } catch (error) {
          next(error);
        }
      });
    }
    requireMemberOf(req, res, vaultId);
    await shredReceipt(hash);
    res.json({ shredded: true });
  });

  // ----- Encrypted override notes ---------------------------------------------
  // AES-256-GCM ciphertext of a family note; only its SHA-256 goes on-chain
  // (as the override's note_hash). Stored beside receipts, never listed.

  app.post("/api/notes", raw, async (req, res) => {
    if (!(req.body instanceof Buffer) || req.body.length < 28 || req.body.length > 64 * 1024) {
      throw new ReceiptError("Send a note's AES-256-GCM ciphertext (max 64 KB)");
    }
    const bytes = new Uint8Array(req.body);
    const hash = sha256Hex(bytes);
    const declared = req.get("x-receipt-sha256")?.toLowerCase();
    if (declared && declared !== hash) throw new ReceiptError("Uploaded bytes do not match the declared SHA-256", 422);
    await blobs.put(hash, bytes);
    res.status(201).json({ hash });
  });

  app.get("/api/notes/:hash", async (req, res) => {
    const bytes = await blobs.get(hashParam(req));
    if (!bytes) return void res.status(404).json({ error: "Note not found" });
    res.type("application/octet-stream").set("Cache-Control", "no-store").send(Buffer.from(bytes));
  });

  // ----- Merchant links ---------------------------------------------------------

  app.post("/api/merchant/links", (req, res, next) => {
    const body = req.body as Record<string, unknown>;
    const category = String(body.category ?? "");
    if (!isCategory(category)) throw new ReceiptError("Unknown category");
    const vaultId = vaultOf(req);
    const make = () => res.status(201).json(createLink(Number(body.jarId), category, Number(body.ttlMinutes ?? 60), vaultId));
    if (vaultId === config.contracts.vault) return requireAdmin(req, res, () => {
      try {
        make();
      } catch (error) {
        next(error);
      }
    });
    requireMemberOf(req, res, vaultId);
    make();
  });

  app.get("/api/merchant/links/:token", (req, res) => {
    const link = describeLink(String(req.params.token));
    if (!link) return void res.status(404).json({ error: "Unknown link" });
    res.json(link);
  });

  app.post("/api/merchant/upload/:token", raw, async (req, res) => {
    if (!(req.body instanceof Buffer)) throw new ReceiptError("Send ciphertext as application/octet-stream");
    const result = await uploadWithLink(
      String(req.params.token),
      new Uint8Array(req.body),
      String(req.query.amountHint ?? "0"),
      req.get("x-receipt-sha256")?.toLowerCase(),
    );
    // Only what the merchant needs: the hash and its on-chain proof.
    res.status(201).json({ hash: result.receipt.hash, txHash: result.txHash, txUrl: result.txUrl });
  });

  // ----- Keeper -------------------------------------------------------------------

  app.get("/api/keeper/log", (_req, res) => {
    res.json({ events: recentKeeperLog() });
  });

  app.post("/api/keeper/run", requireAdmin, async (_req, res) => {
    const relay = await runRelayCycle();
    const keeper = await runKeeperCycle();
    res.json(json({ relay, keeper }));
  });

  // ----- Accounts and sign-in -------------------------------------------------------

  app.post("/api/auth/challenge", async (req, res) => {
    res.json(await createChallenge(String((req.body as Record<string, unknown>).address ?? "")));
  });

  app.post("/api/auth/verify", async (req, res) => {
    const body = req.body as Record<string, unknown>;
    const session = await verifyChallenge(String(body.address ?? ""), String(body.proof ?? ""));
    // Testnet: create a brand-new G... account in the background so it can sign later.
    void ensureAccount(session.address).catch((error) => console.warn("[auth] friendbot:", String(error)));
    res.json({ ...session, account: getAccount(session.address) });
  });

  app.post("/api/auth/logout", (req, res) => {
    const token = bearerToken(req);
    if (token) endSession(token);
    res.json({ ok: true });
  });

  app.get("/api/me", requireSession, async (_req, res) => {
    const address = res.locals.address as string;
    // Token balance is read live from the token contract; null when it can't be read
    // (e.g. a quick account with no TUSDC trustline yet).
    const read = (token: string, untrusted: string | null = null) =>
      token
        ? query<bigint>(token, "balance", { id: address }).then(String, (error: unknown) =>
            error instanceof ChainError && error.decoded.name === "TrustlineMissing" ? untrusted : null,
          )
        : null;
    // pesoBalance is null for a G... account with no TPHP trustline yet (it can't receive claims).
    const [balance, pesoBalance] = await Promise.all([read(config.contracts.token, "0"), read(config.contracts.pesoToken)]);
    res.json({ account: getAccount(address), households: householdsFor(address), balance, pesoBalance });
  });

  app.patch("/api/me", requireSession, (req, res) => {
    const address = res.locals.address as string;
    setName(address, String((req.body as Record<string, unknown>).name ?? ""));
    res.json({ account: getAccount(address) });
  });

  /** Testnet only: Friendbot XLM plus 100 test TUSDC. */
  app.post("/api/fund", requireSession, async (req, res) => {
    res.json(await fund(res.locals.address as string, (req.body as Record<string, unknown> | undefined)?.amount ?? 100));
  });

  // ----- Households ------------------------------------------------------------------

  /** Deploys the OFW's own vault (deploy fee paid by the RateJar sponsor key). */
  app.post("/api/households", requireSession, async (req, res) => {
    const address = res.locals.address as string;
    const account = getAccount(address);
    const fallback = account?.name ? `${account.name}'s family` : "My family";
    res.status(201).json(await createHousehold(address, String((req.body as Record<string, unknown>).name ?? fallback)));
  });

  app.get("/api/households/:vault/members", requireSession, (req, res) => {
    const vaultId = String(req.params.vault);
    if (!memberRole(vaultId, res.locals.address as string)) throw new AuthError("You are not in this household", 403);
    const family = req.query.family === undefined ? undefined : Number(req.query.family);
    res.json({ members: members(vaultId, Number.isInteger(family) ? family : undefined) });
  });

  app.post("/api/households/:vault/invites", requireSession, (req, res) => {
    const body = req.body as Record<string, unknown>;
    res.status(201).json(createInvite(String(req.params.vault), res.locals.address as string, body.role, body.familyId));
  });

  /** Another family inside the owner's vault: a name and its own jars, no new deploy. */
  app.post("/api/households/:vault/families", requireSession, (req, res) => {
    res.status(201).json(createFamily(String(req.params.vault), res.locals.address as string, (req.body as Record<string, unknown>).name));
  });

  app.post("/api/households/:vault/families/:family/jars", requireSession, (req, res) => {
    const jarId = (req.body as Record<string, unknown>).jarId;
    res.json(assignJar(String(req.params.vault), res.locals.address as string, req.params.family, jarId));
  });

  app.get("/api/invites/:token", (req, res) => {
    const invite = describeInvite(String(req.params.token));
    if (!invite) return void res.status(404).json({ error: "Unknown invite" });
    res.json(invite);
  });

  app.post("/api/invites/:token/accept", requireSession, (req, res) => {
    res.json({ household: acceptInvite(String(req.params.token), res.locals.address as string) });
  });

  // ----- User-signed, fee-sponsored vault calls ----------------------------------------

  app.post("/api/tx", requireSession, async (req, res) => {
    const me = res.locals.address as string;
    const body = req.body as { method?: unknown; args?: Record<string, unknown> };
    const vaultId = vaultOf(req);
    if (vaultId === config.contracts.vault) throw new HouseholdError("The demo household uses Demo Testnet Keys");
    if (!memberRole(vaultId, me)) throw new AuthError("You are not in this household", 403);
    await ensureAccount(me);
    const snapshot = await vaultSnapshot(false, vaultId);
    const method = String(body.method ?? "");
    const call = buildVaultCall(method, body.args ?? {}, {
      vaultId,
      me,
      owner: snapshot?.vault.owner ?? "",
      cosigners: snapshot?.cosigners ?? [],
      pesoToken: config.contracts.pesoToken,
      cashOutPartner: config.fxPartner,
    });
    const twoSigners = call.fn === "approve_override" && Array.isArray(call.args.approvers) && call.args.approvers.length > 1;
    const prepared = await prepare({
      vaultId,
      contractId: call.contractId,
      method,
      fn: call.fn,
      args: call.args,
      summary: call.summary,
      createdBy: me,
      guardians: guardiansOwnedBy(vaultId, me),
      ttlLedgers: twoSigners ? 17_280 : 720, // ~1 day for a second co-signer, ~1 hour otherwise
    });
    res.json(json(prepared));
  });

  app.post("/api/tx/:id/signatures", requireSession, async (req, res) => {
    const body = req.body as Record<string, unknown>;
    const entry = String(body.entry ?? "");
    const me = res.locals.address as string;
    // `as`: the owner adds their post-quantum guardian's ML-DSA-signed entry.
    let signer = me;
    if (typeof body.as === "string" && body.as !== me) {
      const guardian = guardianInfo(body.as);
      const request = getRequest(String(req.params.id));
      if (!guardian || guardian.owner !== me || guardian.vault_id !== request.vaultId) {
        throw new AuthError("You can't sign for that address", 403);
      }
      signer = guardian.address;
    } else {
      await ensureAccount(me);
    }
    try {
      const outcome = await addSignature(String(req.params.id), signer, entry);
      res.json(json(outcome));
    } catch (error) {
      // A guardian's __check_auth traps inside the ML-DSA host function, which the
      // host reports only as a missing authorization. Say which signature failed.
      const request = getRequest(String(req.params.id));
      const guarded = request.entries.some((e) => guardianInfo(e.address));
      if (guarded && error instanceof ChainError && /AuthInvalidAction|Crypto/.test(error.message)) {
        throw new SponsorError(
          "The post-quantum (ML-DSA-65) signature did not verify on-chain, so the vault refused the change. Use the key this device saved when you turned the lock on.",
          422,
        );
      }
      throw error;
    }
  });

  /** Deploys a CAP-87 post-quantum guardian for the vault owner's ML-DSA-65 key. */
  app.post("/api/pq/guardian", requireSession, async (req, res) => {
    const me = res.locals.address as string;
    const body = req.body as Record<string, unknown>;
    const vaultId = String(body.vault ?? "");
    if (vaultId === config.contracts.vault) throw new HouseholdError("The demo family is shared, so its lock can't be turned on. Make your own family to try it");
    if (memberRole(vaultId, me) !== "ofw") throw new AuthError("Only the household's owner can set the post-quantum lock", 403);
    const snapshot = await vaultSnapshot(true, vaultId);
    if (!snapshot?.pqLock.supported) {
      throw new HouseholdError("This vault was deployed before the post-quantum lock existed; vaults can't be upgraded");
    }
    res.status(201).json(await createGuardian(vaultId, me, body.publicKey));
  });

  app.get("/api/cash-outs", requireSession, (_req, res) => {
    res.json({ cashOuts: cashOutsOf(res.locals.address as string) });
  });

  app.get("/api/tx/pending", requireSession, (req, res) => {
    res.json({ requests: pendingFor(vaultOf(req), res.locals.address as string) });
  });

  app.get("/api/tx/:id", requireSession, (req, res) => {
    res.json(getRequest(String(req.params.id)));
  });

  // ----- Demo controls (simulated, clearly labeled) --------------------------------

  app.get("/api/demo/state", requireDemo, (_req, res) => {
    res.json({ simulated: true, fxMode: demoMode() });
  });

  /** Both relays sign one chosen rate (simulated), e.g. { "rate": "64.55" }. */
  app.post("/api/demo/fx/fixed", requireDemo, async (req, res) => {
    const rate = Number((req.body as { rate?: unknown })?.rate);
    if (!Number.isFinite(rate) || rate < 40 || rate > 90) return void res.status(400).json({ error: "rate must be between 40 and 90 PHP" });
    setFixedRate(toScaled(rate));
    const relay = await runRelayCycle();
    invalidateSnapshot();
    res.json(json({ simulated: true, fxMode: "fixed", rate: toScaled(rate).toString(), relay }));
  });

  app.post("/api/demo/fx/:mode", requireDemo, async (req, res) => {
    const mode = String(req.params.mode);
    const map: Record<string, DemoMode> = { spike: "spike", stale: "stale", restore: "live", live: "live" };
    const next = map[mode];
    if (!next) return void res.status(400).json({ error: "Mode must be spike, stale or restore" });
    setDemoMode(next);
    const relay = next === "stale" ? [] : await runRelayCycle();
    invalidateSnapshot();
    res.json(json({ simulated: next !== "live", fxMode: next, relay }));
  });

  app.get("/api/demo/roles", requireDemo, (_req, res) => {
    res.json({ demoSigner: true, roles: demoRoleAddresses() });
  });

  /** Pesos the demo family member has claimed and not cashed out yet. */
  app.get("/api/demo/wallet", requireDemo, async (_req, res) => {
    const { family } = demoRoleAddresses();
    const pesos = family && config.contracts.pesoToken ? await query<bigint>(config.contracts.pesoToken, "balance", { id: family }) : null;
    res.json({ demoSigner: true, pesoBalance: pesos?.toString() ?? null });
  });

  /** Vault calls signed with server-held Demo Testnet Keys (badged in the UI). */
  app.post("/api/demo/act", requireDemo, async (req, res) => {
    const body = req.body as { role?: unknown; method?: unknown; args?: Record<string, unknown> };
    if (!isDemoRole(body.role)) return void res.status(400).json({ error: "role must be owner, family or cosigner" });
    res.json(await runDemoAction(body.role, String(body.method ?? ""), body.args ?? {}));
  });

  app.post("/api/demo/receipts/:hash/tamper", requireDemo, async (req, res) => {
    res.json({ simulated: true, ...(await toggleTamper(hashParam(req))) });
  });

  // ----- Errors -------------------------------------------------------------------

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Not found" });
  });

  // ----- Hosted web app (single-service deploys) -------------------------------------
  // In development Vite serves the app and proxies /api; in a deploy the server
  // hosts the built app, so the browser, API and passkeys share one HTTPS origin.
  if (existsSync(join(config.webDist, "index.html"))) {
    app.use((_req, res, next) => {
      res.set("X-Content-Type-Options", "nosniff");
      res.set("Referrer-Policy", "strict-origin-when-cross-origin");
      next();
    });
    app.use(express.static(config.webDist, { index: false, maxAge: "1h" }));
    // Client-side routes (/jars, /join/:token, ...) all load the app shell.
    app.use((req, res, next) => {
      if (req.method !== "GET" || !req.accepts("html")) return next();
      res.set("Cache-Control", "no-cache");
      res.sendFile(join(config.webDist, "index.html"));
    });
  }

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof ChainError) {
      return void res.status(422).json({ error: error.message, decoded: error.decoded });
    }
    if (error instanceof ReceiptError) return void res.status(error.status).json({ error: error.message });
    if (error instanceof AttestationInputError) return void res.status(400).json({ error: error.message });
    if (error instanceof DemoActionError) return void res.status(400).json({ error: error.message });
    if (error instanceof MissingKeyError) return void res.status(503).json({ error: error.message });
    if (error instanceof AuthError) return void res.status(error.status).json({ error: error.message });
    if (error instanceof HouseholdError) return void res.status(error.status).json({ error: error.message });
    if (error instanceof SponsorError) return void res.status(error.status).json({ error: error.message });
    if (error instanceof VaultCallError) return void res.status(400).json({ error: error.message });
    const status = (error as { status?: number; statusCode?: number }).status ?? 500;
    if (status >= 500) console.error(error);
    res.status(status).json({ error: status >= 500 ? "Internal error" : String((error as Error).message) });
  });

  return app;
}
