// Maps a friendly vault action (camelCase args from the web app) to the
// contract function and its native arguments, for a signed-in user `me`.
// The contract itself decides whether `me` may do it (require_auth plus its
// own owner / recipient / co-signer checks); this only shapes the call.

import { jarAddress } from "./chain.js";
import { CATEGORY_TO_CHAIN, isCategory } from "./receipts.js";

export class VaultCallError extends Error {}

const HASH = /^[0-9a-f]{64}$/;
const ADDRESS = /^[GC][A-Z2-7]{55}$/;
const JAR_KINDS = ["Groceries", "Tuition", "Utilities", "Emergency", "Rent", "Savings", "Medical", "Other"];
const TIERS = ["Locked", "Everyday", "Emergency"];

function u64(value: unknown, field: string): bigint {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(n) || n < 0) throw new VaultCallError(`${field} must be a non-negative integer`);
  return BigInt(n);
}

function i128(value: unknown, field: string): bigint {
  if (typeof value !== "string" || !/^\d+$/.test(value)) throw new VaultCallError(`${field} must be an integer string`);
  return BigInt(value);
}

function hash(value: unknown, field: string): Buffer {
  if (typeof value !== "string" || !HASH.test(value)) throw new VaultCallError(`${field} must be SHA-256 hex`);
  return Buffer.from(value, "hex");
}

function optionalHash(value: unknown, field: string): Buffer | undefined {
  return value === undefined || value === null || value === "" ? undefined : hash(value, field);
}

function address(value: unknown, field: string): string {
  const text = String(value ?? "");
  if (!ADDRESS.test(text)) throw new VaultCallError(`${field} must be a G... or C... address`);
  return text;
}

const unit = (tag: string) => ({ tag, values: undefined });

export interface VaultCall {
  fn: string;
  args: Record<string, unknown>;
  /** Plain words for anyone asked to co-sign. */
  summary: string;
}

export interface CallContext {
  vaultId: string;
  me: string;
  /** Registered emergency co-signers (for 2-of-2 approvals). */
  cosigners: string[];
  owner: string;
}

export function buildVaultCall(method: string, a: Record<string, unknown>, ctx: CallContext): VaultCall {
  const { vaultId, me } = ctx;
  switch (method) {
    case "deposit_to_jar":
      return {
        fn: "deposit_to_jar",
        args: { from: me, jar: jarAddress(vaultId, u64(a.jarId, "jarId")), amount: i128(a.amount, "amount") },
        summary: `Deposit into jar ${a.jarId}`,
      };
    case "create_order": {
      const splits = Array.isArray(a.splits) ? a.splits : [];
      return {
        fn: "create_order",
        args: {
          amount: i128(a.amount, "amount"),
          target_rate: i128(a.targetRate, "targetRate"),
          partner_spread_bps: Number(u64(a.partnerSpreadBps, "partnerSpreadBps")),
          min_effective_rate: i128(a.minEffectiveRate, "minEffectiveRate"),
          splits: splits.map((s: Record<string, unknown>) => ({
            jar_id: u64(s.jarId, "splits.jarId"),
            bps: Number(u64(s.bps, "splits.bps")),
          })),
          deadline_ts: u64(a.deadlineTs, "deadlineTs"),
          fallback: unit(a.fallback === "SendAtCurrent" ? "SendAtCurrent" : "Refund"),
          attestation_hash: hash(a.attestationHash, "attestationHash"),
        },
        summary: "Lock money for a target-rate order",
      };
    }
    case "cancel_order":
      return { fn: "cancel_order", args: { order_id: u64(a.orderId, "orderId") }, summary: `Cancel order #${a.orderId}` };
    case "create_jar": {
      const kind = String(a.kind ?? "");
      const tier = String(a.tier ?? "");
      if (!JAR_KINDS.includes(kind)) throw new VaultCallError("Unknown jar kind");
      if (!TIERS.includes(tier)) throw new VaultCallError("Unknown trust tier");
      return {
        fn: "create_jar",
        args: {
          kind: unit(kind),
          tier: unit(tier),
          recipient: a.recipient ? address(a.recipient, "recipient") : me,
          fast_lane_cap: i128(String(a.fastLaneCap ?? "0"), "fastLaneCap"),
        },
        summary: `Create a ${kind} jar`,
      };
    }
    case "set_jar_recipient":
      return {
        fn: "set_jar_recipient",
        args: { jar_id: u64(a.jarId, "jarId"), recipient: address(a.recipient, "recipient") },
        summary: `Change who jar ${a.jarId} pays out to`,
      };
    case "set_pq_guardian":
      return {
        fn: "set_pq_guardian",
        args: { guardian: a.guardian ? address(a.guardian, "guardian") : undefined },
        summary: a.guardian ? "Turn on the post-quantum lock" : "Turn off the post-quantum lock",
      };
    case "set_emergency_cosigners": {
      const list = Array.isArray(a.cosigners) ? a.cosigners.map((c, i) => address(c, `cosigners[${i}]`)) : [];
      return { fn: "set_emergency_cosigners", args: { cosigners: list }, summary: "Register the emergency co-signers" };
    }
    case "claim_from_jar":
      return {
        fn: "claim_from_jar",
        args: { jar_id: u64(a.jarId, "jarId"), amount: i128(a.amount, "amount") },
        summary: `Claim from jar ${a.jarId}`,
      };
    case "record_receipt":
      if (!isCategory(a.category)) throw new VaultCallError("Unknown category");
      return {
        fn: "record_receipt",
        args: {
          uploader: me,
          jar_id: u64(a.jarId, "jarId"),
          hash: hash(a.hash, "hash"),
          amount_hint: i128(a.amountHint, "amountHint"),
          category: unit(CATEGORY_TO_CHAIN[a.category]),
          role: unit("Family"),
          replaces_hash: optionalHash(a.replacesHash, "replacesHash"),
        },
        summary: "Record a receipt fingerprint",
      };
    case "request_override":
      return {
        fn: "request_override",
        args: {
          requester: me,
          source_jar_id: u64(a.sourceJarId, "sourceJarId"),
          target_jar_id: u64(a.targetJarId, "targetJarId"),
          amount: i128(a.amount, "amount"),
          note_hash: hash(a.noteHash, "noteHash"),
          bill_receipt_hash: optionalHash(a.billReceiptHash, "billReceiptHash"),
        },
        summary: "Ask to move money between jars once",
      };
    case "approve_override": {
      const id = u64(a.overrideId, "overrideId");
      // The OFW approves alone; a co-signer approval needs both registered co-signers.
      if (me === ctx.owner) {
        return { fn: "approve_override", args: { override_id: id, approvers: [me] }, summary: `Approve request #${id}` };
      }
      if (!ctx.cosigners.includes(me)) throw new VaultCallError("Only the OFW sender or a registered co-signer can approve");
      const other = ctx.cosigners.find((c) => c !== me);
      if (!other) throw new VaultCallError("Two co-signers must be registered first");
      return {
        fn: "approve_override",
        args: { override_id: id, approvers: [me, other] },
        summary: `Approve emergency request #${id} (both co-signers)`,
      };
    }
    case "decline_override":
      return {
        fn: "decline_or_expire_override",
        args: { override_id: u64(a.overrideId, "overrideId"), decliner: me },
        summary: `Decline request #${a.overrideId}`,
      };
    default:
      throw new VaultCallError(`Unknown action ${method}`);
  }
}
