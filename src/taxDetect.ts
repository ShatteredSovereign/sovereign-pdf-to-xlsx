/**
 * Deterministic tax-form kind detection from extracted text.
 *
 * @packageDocumentation
 */
import type { TaxFormKind } from "./taxTypes.js";

const KIND_RULES: readonly (readonly [TaxFormKind, readonly string[]])[] = [
  ["k1-1120s", ["schedule k-1 (form 1120-s)", "schedule k-1 (1120-s)", "form 1120-s schedule k-1"]],
  ["k1-1065", ["schedule k-1 (form 1065)", "schedule k-1 (1065)", "form 1065 schedule k-1"]],
  ["1099-nec", ["form 1099-nec", "1099-nec"]],
  ["1099-misc", ["form 1099-misc", "1099-misc"]],
  ["1099-int", ["form 1099-int", "1099-int"]],
  ["1099-div", ["form 1099-div", "1099-div"]],
  ["1099-b", ["form 1099-b", "1099-b"]],
  ["w2", ["form w-2", "wage and tax statement", "w-2 wage"]],
];

/** Detects a supported tax-form kind, or null when the text is not a tax form. */
export function detectTaxFormKind(text: string): TaxFormKind | null {
  const lower = text.toLowerCase();
  for (const [kind, needles] of KIND_RULES) {
    if (needles.some((n) => lower.includes(n))) {
      return kind;
    }
  }
  return detectK1Fallback(lower);
}

function detectK1Fallback(lower: string): TaxFormKind | null {
  if (!lower.includes("schedule k-1") && !lower.includes("k-1")) {
    return null;
  }
  if (lower.includes("1120-s") || lower.includes("1120s")) return "k1-1120s";
  if (lower.includes("1065")) return "k1-1065";
  return null;
}

/** Extracts a 4-digit tax year from form text. */
export function extractTaxYear(text: string): string | undefined {
  const m = /\b(20\d{2})\b/.exec(text);
  return m?.[1];
}

/** Extracts a labeled party name from form text. */
export function extractLabeledName(text: string, labels: readonly string[]): string | undefined {
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    const hit = nameFromLine(line, labels);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

function nameFromLine(line: string, labels: readonly string[]): string | undefined {
  const lower = line.toLowerCase();
  for (const label of labels) {
    const idx = lower.indexOf(label);
    if (idx === -1) continue;
    const value = line.slice(idx + label.length).replace(/^[:\s]+/, "").trim();
    if (value !== "") return value;
  }
  return undefined;
}
