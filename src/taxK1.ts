/**
 * Deterministic Schedule K-1 parsers for Forms 1065 and 1120-S.
 *
 * @packageDocumentation
 */
import { extractBoxes, type BoxSpec } from "./taxBoxes.js";
import { extractLabeledName, extractTaxYear } from "./taxDetect.js";
import { findMaskedEin, findMaskedSsn } from "./tinMask.js";
import type { ParsedTaxForm, TaxFormKind } from "./taxTypes.js";

const K1_1065_SPECS: readonly BoxSpec[] = [
  { box: "1", label: "Ordinary business income (loss)", needles: ["ordinary business income", "box 1"] },
  { box: "2", label: "Net rental real estate income (loss)", needles: ["net rental real estate", "box 2"] },
  { box: "4a", label: "Guaranteed payments for services", needles: ["guaranteed payments for services"] },
  { box: "4b", label: "Guaranteed payments for capital", needles: ["guaranteed payments for capital"] },
  { box: "4c", label: "Total guaranteed payments", needles: ["total guaranteed payments", "guaranteed payments"] },
  { box: "19", label: "Distributions", needles: ["distributions", "box 19"] },
];

const K1_1120S_SPECS: readonly BoxSpec[] = [
  { box: "1", label: "Ordinary business income (loss)", needles: ["ordinary business income", "box 1"] },
  { box: "2", label: "Net rental real estate income (loss)", needles: ["net rental real estate", "box 2"] },
  { box: "4", label: "Interest income", needles: ["interest income", "box 4"] },
  { box: "5a", label: "Ordinary dividends", needles: ["ordinary dividends", "box 5a"] },
  { box: "16d", label: "Distributions", needles: ["distributions", "box 16"] },
];

function specsFor(kind: TaxFormKind): readonly BoxSpec[] {
  return kind === "k1-1120s" ? K1_1120S_SPECS : K1_1065_SPECS;
}

/** Parses Schedule K-1 (Form 1065 or 1120-S) text. */
export function parseK1(text: string, kind: TaxFormKind): ParsedTaxForm {
  const taxYear = extractTaxYear(text);
  const payerName = extractLabeledName(text, ["partnership name", "corporation name", "entity name"]);
  const recipientName = extractLabeledName(text, ["partner name", "shareholder name"]);
  const payerTin = findMaskedEin(text);
  const recipientTin = findMaskedSsn(text) ?? findMaskedEin(text);
  return {
    kind,
    boxes: extractBoxes(text, specsFor(kind)),
    ...(taxYear !== undefined ? { taxYear } : {}),
    ...(payerName !== undefined ? { payerName } : {}),
    ...(recipientName !== undefined ? { recipientName } : {}),
    ...(payerTin !== undefined ? { payerTin } : {}),
    ...(recipientTin !== undefined ? { recipientTin } : {}),
  };
}
