// Demo Testnet Key signer.
//
// For judges without passkey hardware (and for the roles RateJar cannot ask a
// judge to hold), the server can sign vault calls with the Testnet role keys
// that scripts/deploy-testnet.sh created: OFW Sender (owner), Family Member,
// and the two emergency Co-Signers. This is ONLY enabled with
// ENABLE_DEMO_CONTROLS=true, every response is flagged `demoSigner: true`, and
// the UI badges each such action "Demo Testnet Key". The keys never leave the
// server. Each role may call only the methods listed for it below.

import { invoke, jarAddress, type InvokeResult } from "./chain.js";
import { config } from "./config.js";
import { CATEGORY_TO_CHAIN, isCategory } from "./receipts.js";
import { loadKeypair } from "./signers.js";
import { cashOutInput } from "./vaultCalls.js";
import { invalidateSnapshot } from "./vaultState.js";

export type DemoRole = "owner" | "family" | "cosigner";

export class DemoActionError extends Error {}

const HASH = /^[0-9a-f]{64}$/;

function u64(value: unknown, field: string): bigint {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(n) || n < 0) throw new DemoActionError(`${field} must be a non-negative integer`);
  return BigInt(n);
}

/** Token amounts / rates arrive as decimal integer strings (i128). */
function i128(value: unknown, field: string): bigint {
  if (typeof value !== "string" || !/^\d+$/.test(value)) {
    throw new DemoActionError(`${field} must be an integer string`);
  }
  return BigInt(value);
}

function hash(value: unknown, field: string): Buffer {
  if (typeof value !== "string" || !HASH.test(value)) throw new DemoActionError(`${field} must be SHA-256 hex`);
  return Buffer.from(value, "hex");
}

function optionalHash(value: unknown, field: string): Buffer | undefined {
  return value === undefined || value === null || value === "" ? undefined : hash(value, field);
}

const unit = (tag: string) => ({ tag, values: undefined });

type Handler = (args: Record<string, unknown>) => Promise<InvokeResult<unknown>>;

const vault = () => config.contracts.vault;
const owner = () => loadKeypair(config.identities.owner);
const family = () => loadKeypair(config.identities.family);
const cosignerA = () => loadKeypair(config.identities.cosignerA);
const cosignerB = () => loadKeypair(config.identities.cosignerB);

const HANDLERS: Record<DemoRole, Record<string, Handler>> = {
  owner: {
    deposit_to_jar: (a) =>
      invoke(
        vault(),
        "deposit_to_jar",
        { from: owner().publicKey(), jar: jarAddress(vault(), u64(a.jarId, "jarId")), amount: i128(a.amount, "amount") },
        owner(),
      ),
    create_order: async (a) => {
      const splits = Array.isArray(a.splits) ? a.splits : [];
      const fallback = a.fallback === "SendAtCurrent" ? "SendAtCurrent" : "Refund";
      return invoke(
        vault(),
        "create_order",
        {
          amount: i128(a.amount, "amount"),
          target_rate: i128(a.targetRate, "targetRate"),
          partner_spread_bps: Number(u64(a.partnerSpreadBps, "partnerSpreadBps")),
          min_effective_rate: i128(a.minEffectiveRate, "minEffectiveRate"),
          splits: splits.map((s: Record<string, unknown>) => ({
            jar_id: u64(s.jarId, "splits.jarId"),
            bps: Number(u64(s.bps, "splits.bps")),
          })),
          deadline_ts: u64(a.deadlineTs, "deadlineTs"),
          fallback: unit(fallback),
          attestation_hash: hash(a.attestationHash, "attestationHash"),
        },
        owner(),
      );
    },
    cancel_order: (a) => invoke(vault(), "cancel_order", { order_id: u64(a.orderId, "orderId") }, owner()),
    approve_override: (a) =>
      invoke(
        vault(),
        "approve_override",
        { override_id: u64(a.overrideId, "overrideId"), approvers: [owner().publicKey()] },
        owner(),
      ),
    decline_override: (a) =>
      invoke(
        vault(),
        "decline_or_expire_override",
        { override_id: u64(a.overrideId, "overrideId"), decliner: owner().publicKey() },
        owner(),
      ),
    create_jar: (a) => {
      const kinds = ["Groceries", "Tuition", "Utilities", "Emergency", "Rent", "Savings", "Medical", "Other"];
      const tiers = ["Locked", "Everyday", "Emergency"];
      const kind = String(a.kind ?? "");
      const tier = String(a.tier ?? "");
      if (!kinds.includes(kind)) throw new DemoActionError("Unknown jar kind");
      if (!tiers.includes(tier)) throw new DemoActionError("Unknown trust tier");
      const recipient = a.recipient ? String(a.recipient) : family().publicKey();
      if (!/^[GC][A-Z2-7]{55}$/.test(recipient)) throw new DemoActionError("recipient must be a G... or C... address");
      return invoke(
        vault(),
        "create_jar",
        { kind: unit(kind), tier: unit(tier), recipient, fast_lane_cap: i128(String(a.fastLaneCap ?? "0"), "fastLaneCap") },
        owner(),
      );
    },
    // No emergency_freeze here: anyone could lock the shared demo family for everyone.
    assign_pesos: (a) => invoke(vault(), "assign_pesos", { jar_id: u64(a.jarId, "jarId") }, owner()),
    recover_usdc: () => invoke(vault(), "recover_usdc", {}, owner()),
    set_jar_recipient: (a) => {
      const recipient = String(a.recipient ?? "");
      if (!/^[GC][A-Z2-7]{55}$/.test(recipient)) throw new DemoActionError("recipient must be a G... or C... address");
      return invoke(vault(), "set_jar_recipient", { jar_id: u64(a.jarId, "jarId"), recipient }, owner());
    },
  },
  family: {
    cash_out: (a) => {
      const { amount } = cashOutInput(a);
      if (!config.contracts.pesoToken || !config.fxPartner) throw new DemoActionError("Cash-out is not set up on this server");
      return invoke(config.contracts.pesoToken, "transfer", { from: family().publicKey(), to: config.fxPartner, amount }, family());
    },
    claim_from_jar: (a) =>
      invoke(vault(), "claim_from_jar", { jar_id: u64(a.jarId, "jarId"), amount: i128(a.amount, "amount") }, family()),
    record_receipt: (a) => {
      if (!isCategory(a.category)) throw new DemoActionError("Unknown category");
      return invoke(
        vault(),
        "record_receipt",
        {
          uploader: family().publicKey(),
          jar_id: u64(a.jarId, "jarId"),
          hash: hash(a.hash, "hash"),
          amount_hint: i128(a.amountHint, "amountHint"),
          category: unit(CATEGORY_TO_CHAIN[a.category]),
          role: unit("Family"),
          replaces_hash: optionalHash(a.replacesHash, "replacesHash"),
        },
        family(),
      );
    },
    request_override: (a) =>
      invoke(
        vault(),
        "request_override",
        {
          requester: family().publicKey(),
          source_jar_id: u64(a.sourceJarId, "sourceJarId"),
          target_jar_id: u64(a.targetJarId, "targetJarId"),
          amount: i128(a.amount, "amount"),
          note_hash: hash(a.noteHash, "noteHash"),
          bill_receipt_hash: optionalHash(a.billReceiptHash, "billReceiptHash"),
        },
        family(),
      ),
  },
  cosigner: {
    // Both registered co-signers sign the same transaction (2-of-2).
    approve_override: (a) =>
      invoke(
        vault(),
        "approve_override",
        { override_id: u64(a.overrideId, "overrideId"), approvers: [cosignerA().publicKey(), cosignerB().publicKey()] },
        cosignerA(),
        [cosignerB()],
      ),
    decline_override: (a) =>
      invoke(
        vault(),
        "decline_or_expire_override",
        { override_id: u64(a.overrideId, "overrideId"), decliner: cosignerA().publicKey() },
        cosignerA(),
      ),
  },
};

export function isDemoRole(value: unknown): value is DemoRole {
  return value === "owner" || value === "family" || value === "cosigner";
}

export async function runDemoAction(role: DemoRole, method: string, args: Record<string, unknown>) {
  const handler = HANDLERS[role][method];
  if (!handler) throw new DemoActionError(`The ${role} role cannot call ${method}`);
  const result = await handler(args);
  invalidateSnapshot();
  return {
    demoSigner: true,
    role,
    method,
    hash: result.hash,
    url: result.url,
    result: typeof result.result === "bigint" ? result.result.toString() : (result.result ?? null),
  };
}

/** Public addresses of the demo roles, so the UI can show who signs. */
export function demoRoleAddresses() {
  const safe = (load: () => { publicKey(): string }) => {
    try {
      return load().publicKey();
    } catch {
      return null;
    }
  };
  return {
    owner: safe(owner),
    family: safe(family),
    cosignerA: safe(cosignerA),
    cosignerB: safe(cosignerB),
  };
}
