// Turns Soroban RPC failures into named errors.
//
// A failed simulation or transaction reports contract errors as
// `Error(Contract, #109)` inside its message and diagnostic event log. The
// code alone is ambiguous across contracts, so RateJar keeps its ranges
// disjoint (vault 1–99, oracle_guard 100–199) and the smart-account stack
// uses 3000+. The tables below were read from the contract sources and the
// live Testnet interfaces (see PREFLIGHT.md).

export type ErrorSource =
  | "rate_jar_vault"
  | "oracle_guard"
  | "smart_account"
  | "spending_limit_policy"
  | "threshold_policy"
  | "webauthn_verifier"
  | "token"
  | "host";

export interface DecodedError {
  /** Short name, e.g. "OracleJumpTooHigh". */
  name: string;
  /** Contract error code, when the failure was a contract error. */
  code?: number;
  source: ErrorSource;
  /** One plain-English sentence for the UI. */
  message: string;
  /** The raw text the decoder worked from (trimmed). */
  raw: string;
}

type Table = Record<number, [name: string, message: string]>;

const VAULT: Table = {
  1: ["Unauthorized", "This account is not allowed to do that."],
  2: ["Frozen", "The vault is frozen by the owner."],
  3: ["InvalidAmount", "The amount must be greater than zero."],
  4: ["JarNotFound", "That jar does not exist."],
  5: ["TooManyJars", "The vault already has the maximum of 8 jars."],
  6: ["InvalidJarAddress", "That muxed address does not belong to this vault."],
  7: ["MissingJarId", "Deposit to a jar's W... address, not the plain vault address."],
  8: ["InvalidSplits", "Jar splits must be distinct jars that add up to exactly 100%."],
  9: ["InvalidRate", "Rates must be greater than zero."],
  10: ["InvalidSpread", "The partner spread can be at most 10%."],
  11: ["InvalidDeadline", "The deadline must be in the future and within 90 days."],
  12: ["OrderNotFound", "That order does not exist."],
  13: ["OrderNotPending", "The order is no longer pending."],
  14: ["TargetNotReached", "The validated rate has not reached the target yet."],
  15: ["EffectiveRateBelowFloor", "After the partner spread, the rate is below the order's floor."],
  16: ["InsufficientJarBalance", "The jar does not hold enough for this."],
  17: ["DuplicateReceipt", "This receipt hash is already recorded."],
  18: ["ReceiptNotFound", "That receipt hash is not recorded."],
  19: ["ReceiptAlreadyRevised", "That receipt already has a revision; revise the latest one."],
  20: ["ReceiptJarMismatch", "A revision must belong to the same jar as the original."],
  21: ["OverrideNotFound", "That override request does not exist."],
  22: ["OverrideNotPending", "The override request is no longer pending."],
  23: ["OverrideExpired", "The override request expired after 48 hours."],
  24: ["OverrideNotExpired", "The request has not expired; only the owner or a co-signer can decline it."],
  25: ["OwnerApprovalRequired", "Overrides from this jar need the OFW owner's approval."],
  26: ["InvalidApprovers", "Approve as the owner, or as both registered co-signers."],
  27: ["FastLaneCapExceeded", "This would exceed the Emergency jar's monthly co-signer cap."],
  28: ["InvalidCosigners", "Register exactly two distinct co-signers other than the owner."],
  29: ["SameJar", "Source and target jars must differ."],
  30: ["ArithmeticOverflow", "The numbers are too large."],
  31: ["OracleUnavailable", "The oracle guard could not be reached."],
  32: ["InvalidConfig", "Invalid jar configuration."],
  33: ["PartnerLiquidityUnavailable", "The cash-out partner could not deliver the pesos right now; RateJar will retry."],
  34: ["NothingUnassigned", "All the money in the vault already belongs to a jar or an order."],
};

const GUARD: Table = {
  100: ["InvalidConfig", "The oracle guard configuration is invalid."],
  101: ["NoSources", "No price sources are configured."],
  102: ["TooManySources", "The oracle guard already has the maximum number of sources."],
  103: ["DuplicateSource", "That price source is already registered."],
  104: ["UnknownSource", "That price source is not registered."],
  105: ["InsufficientSources", "Too few price sources are reporting; the guard fails closed."],
  106: ["StalePrice", "The price feed is stale; the guard fails closed."],
  107: ["InvalidPrice", "A source reported an invalid price."],
  108: ["OracleDeviationTooHigh", "Price sources disagree too much; the guard fails closed."],
  109: ["OracleJumpTooHigh", "The rate jumped too far from the last accepted rate; the guard fails closed."],
  110: ["RateOutOfBounds", "The rate is outside the sanity band."],
  111: ["UnknownRelay", "That relay key is not registered."],
  112: ["RelayReplay", "That relay price is not newer than the last one."],
  113: ["RelayTimestampInFuture", "The relay price is timestamped in the future."],
  114: ["ArithmeticOverflow", "The oracle math overflowed."],
};

const SMART_ACCOUNT: Table = {
  3000: ["ContextRuleNotFound", "The smart account has no matching context rule."],
  3002: ["UnvalidatedContext", "The smart account could not validate this operation."],
  3003: ["ExternalVerificationFailed", "The passkey or key signature did not verify."],
  3004: ["NoSignersAndPolicies", "A context rule needs signers or policies."],
  3005: ["PastValidUntil", "The context rule has expired."],
  3006: ["SignerNotFound", "That signer is not on this smart account."],
  3007: ["DuplicateSigner", "That signer is already registered."],
  3008: ["PolicyNotFound", "That policy is not installed."],
  3009: ["DuplicatePolicy", "That policy is already installed."],
  3010: ["TooManySigners", "Too many signers on this rule."],
  3011: ["TooManyPolicies", "Too many policies on this rule."],
  3012: ["MathOverflow", "Smart account math overflowed."],
  3013: ["KeyDataTooLarge", "Signer key data is too large."],
  3014: ["ContextRuleIdsLengthMismatch", "Context rule ids do not match the auth contexts."],
  3015: ["NameTooLong", "The context rule name is too long."],
  3016: ["UnauthorizedSigner", "This signer is not authorized for the operation."],
  3017: ["DelegatedSignerIsContextContract", "A contract cannot be a delegated signer for itself."],
  3018: ["SelfDelegatedSigner", "A smart account cannot delegate to itself."],
};

const THRESHOLD: Table = {
  3200: ["SmartAccountNotInstalled", "The threshold policy is not installed on this account."],
  3201: ["InvalidThreshold", "Not enough signers approved (threshold policy)."],
  3202: ["NotAllowed", "The threshold policy does not allow this."],
  3203: ["AlreadyInstalled", "The threshold policy is already installed."],
};

const SPENDING_LIMIT: Table = {
  3220: ["SmartAccountNotInstalled", "The spending-limit policy is not installed on this account."],
  3221: ["SpendingLimitExceeded", "This would exceed the account's spending limit."],
  3222: ["InvalidLimitOrPeriod", "The spending limit or period is invalid."],
  3223: ["NotAllowed", "The spending-limit policy does not allow this."],
  3224: ["HistoryCapacityExceeded", "The spending-limit history is full (815 entries)."],
  3225: ["AlreadyInstalled", "The spending-limit policy is already installed."],
  3226: ["LessThanZero", "Amounts cannot be negative."],
  3227: ["OnlyCallContractAllowed", "The spending-limit policy only applies to contract calls."],
};

const WEBAUTHN: Table = {
  3110: ["SignaturePayloadInvalid", "The passkey signature payload is invalid."],
  3111: ["ClientDataTooLong", "The passkey client data is too long."],
  3112: ["JsonParseError", "The passkey client data could not be parsed."],
  3113: ["TypeFieldInvalid", "The passkey response type is invalid."],
  3114: ["ChallengeInvalid", "The passkey challenge does not match the transaction."],
  3115: ["AuthDataFormatInvalid", "The passkey authenticator data is malformed."],
  3116: ["PresentBitNotSet", "The passkey did not confirm user presence."],
  3117: ["VerifiedBitNotSet", "The passkey did not confirm user verification."],
  3118: ["BackupEligibilityAndStateNotSet", "The passkey backup flags are inconsistent."],
  3119: ["KeyDataInvalid", "The passkey public key is invalid."],
};

// Stellar Asset Contract (SAC) errors. Their codes overlap the vault's, so
// they are only used when the event log shows the token contract raised them.
const TOKEN: Table = {
  1: ["InternalError", "The token contract hit an internal error."],
  2: ["OperationNotSupported", "The token does not support this operation."],
  3: ["AlreadyInitialized", "The token contract is already initialized."],
  4: ["Unauthorized", "The token rejected the caller."],
  5: ["AuthenticationError", "Token authorization failed."],
  6: ["AccountMissing", "The account does not exist on the network."],
  7: ["AccountIsNotClassic", "The account is not a classic account."],
  8: ["NegativeAmount", "Token amounts cannot be negative."],
  9: ["AllowanceError", "The token allowance is too low."],
  10: ["InsufficientBalance", "The account does not hold enough of this token."],
  11: ["BalanceDeauthorized", "The issuer has frozen this account's balance."],
  12: ["Overflow", "The token amount overflowed."],
  13: ["TrustlineMissing", "The account needs a trustline for this asset."],
};

const TABLES: Record<Exclude<ErrorSource, "host">, Table> = {
  rate_jar_vault: VAULT,
  oracle_guard: GUARD,
  smart_account: SMART_ACCOUNT,
  threshold_policy: THRESHOLD,
  spending_limit_policy: SPENDING_LIMIT,
  webauthn_verifier: WEBAUTHN,
  token: TOKEN,
};

/** Maps known contract ids (C...) to the table their errors come from. */
export type KnownContracts = Record<string, Exclude<ErrorSource, "host">>;

function lookup(code: number): { source: ErrorSource; entry: [string, string] } | null {
  const tables: [ErrorSource, Table][] = [
    ["rate_jar_vault", VAULT],
    ["oracle_guard", GUARD],
    ["smart_account", SMART_ACCOUNT],
    ["threshold_policy", THRESHOLD],
    ["spending_limit_policy", SPENDING_LIMIT],
    ["webauthn_verifier", WEBAUTHN],
  ];
  for (const [source, table] of tables) {
    const entry = table[code];
    if (entry) return { source, entry };
  }
  return null;
}

const HOST_PATTERNS: [RegExp, string, string][] = [
  [/Error\(Auth, InvalidAction\)/, "AuthInvalidAction", "A required signature or authorization is missing."],
  [/Error\(Crypto, InvalidInput\)/, "SignatureInvalid", "A signature did not verify."],
  [/Error\(Budget, ExceededLimit\)/, "ResourceLimitExceeded", "The call exceeded the network's resource limits."],
  [/Error\(Storage, (MissingValue|ExceededLimit)\)/, "StorageError", "A storage entry is missing or archived."],
  [/trustline entry is missing/i, "TrustlineMissing", "The account needs a trustline for this asset."],
  [/txBadSeq/, "BadSequence", "The account's sequence number was out of date; retry."],
  [/txInsufficientBalance|insufficient balance/i, "InsufficientBalance", "The account does not have enough balance."],
];

function textOf(input: unknown): string {
  if (typeof input === "string") return input;
  if (input instanceof Error) return `${input.message}\n${String((input as { cause?: unknown }).cause ?? "")}`;
  try {
    return JSON.stringify(input);
  } catch {
    return String(input);
  }
}

/**
 * Decodes the innermost contract error in an RPC failure.
 *
 * Pass `known` (contract id -> source) so codes that overlap between
 * contracts, such as the token's 1–13 and the vault's 1–32, resolve to the
 * contract that actually raised them.
 */
export function decodeError(input: unknown, known: KnownContracts = {}): DecodedError {
  const raw = textOf(input);
  const trimmed = raw.length > 2_000 ? `${raw.slice(0, 2_000)}…` : raw;

  // Each diagnostic event line names the contract that emitted it. The log is
  // newest first, so the last matching line is where the failure started.
  const eventPattern = /contract:(C[A-Z2-7]{55})[^\n]*?Error\(Contract, #(\d+)\)/g;
  let origin: { contractId: string; code: number } | null = null;
  for (const match of raw.matchAll(eventPattern)) {
    origin = { contractId: match[1]!, code: Number(match[2]) };
  }
  const fallback = raw.match(/Error\(Contract, #(\d+)\)/);
  const code = origin?.code ?? (fallback ? Number(fallback[1]) : undefined);

  if (code !== undefined) {
    const knownSource = origin ? known[origin.contractId] : undefined;
    const fromKnown = knownSource ? TABLES[knownSource][code] : undefined;
    if (knownSource && fromKnown) {
      return { name: fromKnown[0], code, source: knownSource, message: fromKnown[1], raw: trimmed };
    }
    // Without a diagnostic event naming the contract, codes 1-13 could be the
    // vault or the token (SAC). Say so instead of guessing.
    const tokenEntry = TABLES.token[code];
    if (!origin && tokenEntry && TABLES.rate_jar_vault[code]) {
      const [vaultName] = TABLES.rate_jar_vault[code]!;
      return {
        name: `${vaultName}Or${tokenEntry[0]}`,
        code,
        source: "host",
        message: `Contract error #${code}: either the vault's ${vaultName} or the token's ${tokenEntry[0]} (${tokenEntry[1]}) — the RPC returned no diagnostic events to tell them apart.`,
        raw: trimmed,
      };
    }
    const found = lookup(code);
    if (found) {
      const [name, message] = found.entry;
      return { name, code, source: found.source, message, raw: trimmed };
    }
    return {
      name: `ContractError${code}`,
      code,
      source: "host",
      message: `Contract error #${code}.`,
      raw: trimmed,
    };
  }

  for (const [pattern, name, message] of HOST_PATTERNS) {
    if (pattern.test(raw)) return { name, source: "host", message, raw: trimmed };
  }

  return {
    name: "UnknownError",
    source: "host",
    message: raw.split("\n")[0]?.slice(0, 200) || "Unknown error.",
    raw: trimmed,
  };
}

/** "OracleJumpTooHigh (#109)" style label. */
export function errorLabel(decoded: DecodedError): string {
  return decoded.code === undefined ? decoded.name : `${decoded.name} (#${decoded.code})`;
}
