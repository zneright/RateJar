// Prompt-based jar setup.
//
// Turns a plain sentence like "rent, groceries and medicine for Lola, 30% rent"
// into suggested jars with a trust tier and a split. It is a transparent
// keyword matcher that runs in the browser (English and common Tagalog terms),
// not an AI model: nothing is sent anywhere, and the family reviews and edits
// every suggestion before any jar is created on-chain.

import { UNIT } from "./format";

export type JarKind = "Groceries" | "Tuition" | "Utilities" | "Emergency" | "Rent" | "Savings" | "Medical" | "Other";
export type TrustTier = "Locked" | "Everyday" | "Emergency";

export interface JarPlan {
  kind: JarKind;
  tier: TrustTier;
  /** Percentage of each padala, whole numbers summing to 100 across the plan. */
  split: number;
  /** Emergency fast-lane cap per 30 days, in USDC (Emergency tier only). */
  fastLaneUsdc: number;
  /** The words in the prompt that produced this suggestion. */
  matched: string[];
}

interface Rule {
  kind: JarKind;
  tier: TrustTier;
  weight: number;
  words: string[];
}

// Weights reflect a typical OFW household budget; they only seed the split.
const RULES: Rule[] = [
  { kind: "Rent", tier: "Locked", weight: 30, words: ["rent", "upa", "house", "bahay", "apartment", "mortgage", "amortization", "housing"] },
  { kind: "Groceries", tier: "Everyday", weight: 25, words: ["grocer", "food", "pagkain", "palengke", "market", "bigas", "rice", "ulam", "supermarket"] },
  { kind: "Tuition", tier: "Locked", weight: 20, words: ["tuition", "school", "paaralan", "eskwela", "matrikula", "college", "university", "baon", "allowance", "books", "education"] },
  { kind: "Utilities", tier: "Everyday", weight: 12, words: ["utilit", "bill", "electric", "kuryente", "meralco", "water", "tubig", "internet", "wifi", "load", "phone"] },
  { kind: "Medical", tier: "Emergency", weight: 10, words: ["medic", "medicine", "gamot", "hospital", "ospital", "doctor", "doktor", "health", "checkup", "maintenance", "lola", "lolo", "insulin"] },
  { kind: "Emergency", tier: "Emergency", weight: 8, words: ["emergency", "urgent", "biglaan", "accident", "aksidente", "buffer", "rainy"] },
  { kind: "Savings", tier: "Locked", weight: 10, words: ["saving", "ipon", "invest", "future", "retire", "negosyo", "business"] },
];

export const EXAMPLE_PROMPTS = [
  "Rent, groceries, and maintenance medicine for Lola",
  "Tuition for two kids, bills, and an emergency fund",
  "Groceries and kuryente lang, plus ipon",
];

export const DEFAULT_FAST_LANE_USDC = 34; // about ₱2,000 a month

/** Finds "40% rent" or "rent 40%" style hints next to a matched word. */
function percentFor(text: string, word: string): number | null {
  const near = new RegExp(`(\\d{1,3})\\s*%\\s*(?:for\\s+|sa\\s+)?\\w*${word}|${word}\\w*\\s*(?:-|:|=)?\\s*(\\d{1,3})\\s*%`, "i");
  const m = text.match(near);
  const value = m ? Number(m[1] ?? m[2]) : NaN;
  return Number.isFinite(value) && value > 0 && value <= 100 ? value : null;
}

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

export function planJars(prompt: string, slotsLeft: number): { plans: JarPlan[]; unmatched: boolean } {
  const text = prompt.toLowerCase();
  const found: { rule: Rule; matched: string[]; percent: number | null }[] = [];
  for (const rule of RULES) {
    const matched = rule.words.filter((w) => text.includes(w));
    if (matched.length === 0) continue;
    const percent = matched.map((w) => percentFor(text, w)).find((p) => p !== null) ?? null;
    found.push({ rule, matched, percent });
  }

  const plans = found.slice(0, Math.max(0, slotsLeft));
  if (plans.length === 0) return { plans: [], unmatched: prompt.trim().length > 0 };

  // Explicit percentages are honoured; the remainder is shared by weight.
  const fixed = plans.reduce((sum, p) => sum + (p.percent ?? 0), 0);
  const free = plans.filter((p) => p.percent === null);
  const freeWeights = normalizeSplits(free.map((p) => p.rule.weight)).map((s) => (s * Math.max(0, 100 - fixed)) / 100);
  const weights = plans.map((p) => (p.percent !== null ? p.percent : freeWeights[free.indexOf(p)]!));
  const splits = normalizeSplits(weights);

  return {
    plans: plans.map((p, i) => ({
      kind: p.rule.kind,
      tier: p.rule.tier,
      split: splits[i]!,
      fastLaneUsdc: p.rule.tier === "Emergency" ? DEFAULT_FAST_LANE_USDC : 0,
      matched: p.matched,
    })),
    unmatched: false,
  };
}

export const KINDS: JarKind[] = ["Groceries", "Tuition", "Utilities", "Emergency", "Rent", "Savings", "Medical", "Other"];
export const TIERS: TrustTier[] = ["Locked", "Everyday", "Emergency"];

export function fastLaneUnits(plan: JarPlan): string {
  return plan.tier === "Emergency" ? (BigInt(Math.round(plan.fastLaneUsdc)) * UNIT).toString() : "0";
}

// The split chosen at setup seeds the padala form's default allocation.
const SPLIT_KEY = "ratejar-default-split";

export function saveDefaultSplit(split: Record<number, number>): void {
  localStorage.setItem(SPLIT_KEY, JSON.stringify(split));
}

export function loadDefaultSplit(): Record<number, number> | null {
  try {
    const value = JSON.parse(localStorage.getItem(SPLIT_KEY) ?? "null") as Record<number, number> | null;
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}
