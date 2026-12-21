import { formatFixed } from "./format";
import type { Category, Jar } from "./api";
import type { Tone } from "../components/ui";

export function jarLabel(kind: string): string {
  return kind === "Emergency" ? "Emergency Buffer" : kind;
}

export const TIER_TONE: Record<Jar["tier"], Tone> = {
  Locked: "blocked",
  Everyday: "neutral",
  Emergency: "pending",
};

export const TIER_HELP: Record<Jar["tier"], string> = {
  Locked: "Locked: money here can only move if the OFW sender says yes.",
  Everyday: "Everyday: the family can ask to move money; the OFW sender says yes once.",
  Emergency: "Emergency: for urgent needs. The OFW sender, or two family co-signers together, can say yes up to a monthly limit.",
};

export const CATEGORIES: Category[] = ["GROCERIES", "TUITION", "UTILITIES", "MEDICAL", "OTHER"];

export const CATEGORY_LABEL: Record<Category, string> = {
  GROCERIES: "Groceries",
  TUITION: "Tuition",
  UTILITIES: "Utilities",
  MEDICAL: "Medical",
  OTHER: "Other",
};

/** The receipt category a jar's spending most likely falls under. */
export function defaultCategory(kind: string): Category {
  switch (kind) {
    case "Groceries":
      return "GROCERIES";
    case "Tuition":
      return "TUITION";
    case "Utilities":
      return "UTILITIES";
    case "Emergency":
    case "Medical":
      return "MEDICAL";
    default:
      return "OTHER";
  }
}

export function jarName(jars: Jar[] | undefined, id: number): string {
  const jar = jars?.find((j) => j.id === id);
  return jar ? jarLabel(jar.kind) : `Jar ${id}`;
}

/**
 * Jars hold pesos (TPHP) at the rate locked when an order settled. A vault
 * from before peso jars still holds USDC, so read the unit from its config.
 */
export function jarMoney(state: { vault: { pesoToken: string | null } } | null | undefined) {
  const peso = state ? Boolean(state.vault.pesoToken) : true;
  return {
    peso,
    /** "₱1,234.50" or "12.50 USDC" */
    format: (units: bigint | string) => (peso ? `₱${formatFixed(units)}` : `${formatFixed(units)} USDC`),
    /** Just the number, for places that print the unit apart. */
    number: (units: bigint | string) => formatFixed(units),
    unit: peso ? "₱" : "USDC",
    fieldLabel: peso ? "pesos, ₱" : "USDC",
  };
}
