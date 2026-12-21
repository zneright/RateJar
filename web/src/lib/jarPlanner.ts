// Jar setup presets: the jar types a family can pick, each with the trust
// tier it gets and a typical share of a padala (only seeds the split, which
// the sender can change on every send).

import { UNIT } from "./format";

export type JarKind = "Groceries" | "Tuition" | "Utilities" | "Emergency" | "Rent" | "Savings" | "Medical" | "Other";
export type TrustTier = "Locked" | "Everyday" | "Emergency";

export interface JarPreset {
  kind: JarKind;
  tier: TrustTier;
  /** Typical share of a padala, before normalising to 100%. */
  weight: number;
  /** One plain line under the jar's name. */
  blurb: string;
}

// Weights reflect a typical OFW household budget.
export const JAR_PRESETS: JarPreset[] = [
  { kind: "Groceries", tier: "Everyday", weight: 25, blurb: "Food and daily needs" },
  { kind: "Utilities", tier: "Everyday", weight: 12, blurb: "Kuryente, tubig, internet, load" },
  { kind: "Rent", tier: "Locked", weight: 30, blurb: "Upa or house payments" },
  { kind: "Tuition", tier: "Locked", weight: 20, blurb: "School fees, baon, books" },
  { kind: "Medical", tier: "Emergency", weight: 10, blurb: "Gamot, check-ups, hospital" },
  { kind: "Emergency", tier: "Emergency", weight: 8, blurb: "For the unexpected" },
  { kind: "Savings", tier: "Locked", weight: 10, blurb: "Ipon for later" },
  { kind: "Other", tier: "Everyday", weight: 8, blurb: "Anything else" },
];

/** Emergency fast-lane cap per 30 days: ₱2,000 (jars hold pesos; a pre-peso vault's jars hold USDC, so $34). */
export const DEFAULT_FAST_LANE_PHP = 2_000;
const LEGACY_FAST_LANE_USDC = 34;

/** Scales weights to whole percentages summing exactly to 100. */
export function normalizeSplits(weights: number[]): number[] {
  const total = weights.reduce((a, b) => a + b, 0);
  if (total <= 0) return weights.map(() => 0);
  const raw = weights.map((w) => (w / total) * 100);
  const floored = raw.map(Math.floor);
  let rest = 100 - floored.reduce((a, b) => a + b, 0);
  // Hand out the remainder to the largest fractional parts.
  const order = raw.map((r, i) => [r - Math.floor(r), i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) {
    if (rest <= 0) break;
    floored[i]! += 1;
    rest -= 1;
  }
  return floored;
}

export const KINDS: JarKind[] = ["Groceries", "Tuition", "Utilities", "Emergency", "Rent", "Savings", "Medical", "Other"];
export const TIERS: TrustTier[] = ["Locked", "Everyday", "Emergency"];

export function fastLaneUnits(tier: TrustTier, peso = true): string {
  if (tier !== "Emergency") return "0";
  return (BigInt(peso ? DEFAULT_FAST_LANE_PHP : LEGACY_FAST_LANE_USDC) * UNIT).toString();
}

// The split chosen at setup seeds the padala form's default allocation.
const SPLIT_KEY = "ratejar-default-split";

/** `scope` keeps one family's split from overwriting another's (vault:family). */
export function saveDefaultSplit(split: Record<number, number>, scope = ""): void {
  localStorage.setItem(scope ? `${SPLIT_KEY}:${scope}` : SPLIT_KEY, JSON.stringify(split));
}

export function loadDefaultSplit(scope = ""): Record<number, number> | null {
  try {
    const value = JSON.parse(localStorage.getItem(scope ? `${SPLIT_KEY}:${scope}` : SPLIT_KEY) ?? "null") as Record<number, number> | null;
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}
