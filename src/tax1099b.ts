/**
 * Deterministic Form 1099-B parser (proceeds, basis, wash sale, term).
 *
 * @packageDocumentation
 */
import { extractBoxes, type BoxSpec } from "./taxBoxes.js";
import { extractLabeledName, extractTaxYear } from "./taxDetect.js";
import { findMaskedEin, findMaskedSsn } from "./tinMask.js";
import type { ParsedTaxForm, TaxFormBox } from "./taxTypes.js";

const B_SPECS: readonly BoxSpec[] = [
  { box: "1a", label: "Description of property", needles: ["description of property", "box 1a"] },
  { box: "1b", label: "Date acquired", needles: ["date acquired", "box 1b"] },
  { box: "1c", label: "Date sold or disposed", needles: ["date sold", "box 1c"] },
  { box: "1d", label: "Proceeds", needles: ["proceeds", "box 1d"] },
  { box: "1e", label: "Cost or other basis", needles: ["cost or other basis", "cost basis", "box 1e"] },
  { box: "1g", label: "Wash sale loss disallowed", needles: ["wash sale", "box 1g"] },
  { box: "4", label: "Federal income tax withheld", needles: ["federal income tax withheld", "box 4"] },
];

function termBox(text: string): TaxFormBox | undefined {
  const lower = text.toLowerCase();
  if (lower.includes("short-term") || lower.includes("short term")) {
    return { box: "2", label: "Short-term / long-term", text: "short-term" };
  }
  if (lower.includes("long-term") || lower.includes("long term")) {
    return { box: "2", label: "Short-term / long-term", text: "long-term" };
  }
  return undefined;
}

/** Parses Form 1099-B text into a typed tax-form record. */
export function parse1099B(text: string): ParsedTaxForm {
  const boxes = extractBoxes(text, B_SPECS);
  const term = termBox(text);
  if (term !== undefined) boxes.push(term);
  const taxYear = extractTaxYear(text);
  const payerName = extractLabeledName(text, ["payer name", "payer:"]);
  const recipientName = extractLabeledName(text, ["recipient name", "recipient:"]);
  const payerTin = findMaskedEin(text);
  const recipientTin = findMaskedSsn(text);
  return {
    kind: "1099-b",
    boxes,
    ...(taxYear !== undefined ? { taxYear } : {}),
    ...(payerName !== undefined ? { payerName } : {}),
    ...(recipientName !== undefined ? { recipientName } : {}),
    ...(payerTin !== undefined ? { payerTin } : {}),
    ...(recipientTin !== undefined ? { recipientTin } : {}),
  };
}
