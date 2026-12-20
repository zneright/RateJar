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
  Locked: "Overrides always need the OFW sender's approval.",
  Everyday: "One-time overrides need the OFW sender's approval.",
  Emergency: "Capped monthly fast lane: OFW sender, or both family co-signers (2-of-2).",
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
