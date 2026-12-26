/**
 * Deterministic 1099-NEC/MISC/INT/DIV parsers.
 *
 * @packageDocumentation
 */
import { extractBoxes, type BoxSpec } from "./taxBoxes.js";
import { extractLabeledName, extractTaxYear } from "./taxDetect.js";
import { findMaskedEin, findMaskedSsn } from "./tinMask.js";
import type { ParsedTaxForm, TaxFormKind } from "./taxTypes.js";

const NEC_SPECS: readonly BoxSpec[] = [
  { box: "1", label: "Nonemployee compensation", needles: ["nonemployee compensation", "box 1"] },
  { box: "4", label: "Federal income tax withheld", needles: ["federal income tax withheld", "box 4"] },
];

const MISC_SPECS: readonly BoxSpec[] = [
  { box: "1", label: "Rents", needles: ["rents", "box 1"] },
  { box: "2", label: "Royalties", needles: ["royalties", "box 2"] },
  { box: "3", label: "Other income", needles: ["other income", "box 3"] },
  { box: "4", label: "Federal income tax withheld", needles: ["federal income tax withheld", "box 4"] },
  { box: "6", label: "Medical and health care payments", needles: ["medical and health", "box 6"] },
  { box: "10", label: "Gross proceeds paid to an attorney", needles: ["gross proceeds", "box 10"] },
];

const INT_SPECS: readonly BoxSpec[] = [
  { box: "1", label: "Interest income", needles: ["interest income", "box 1"] },
  { box: "2", label: "Early withdrawal penalty", needles: ["early withdrawal", "box 2"] },
  { box: "3", label: "Interest on U.S. Savings Bonds", needles: ["savings bonds", "box 3"] },
  { box: "4", label: "Federal income tax withheld", needles: ["federal income tax withheld", "box 4"] },
  { box: "8", label: "Tax-exempt interest", needles: ["tax-exempt interest", "box 8"] },
];

const DIV_SPECS: readonly BoxSpec[] = [
  { box: "1a", label: "Total ordinary dividends", needles: ["ordinary dividends", "box 1a"] },
  { box: "1b", label: "Qualified dividends", needles: ["qualified dividends", "box 1b"] },
  { box: "2a", label: "Total capital gain distr.", needles: ["capital gain", "box 2a"] },
  { box: "4", label: "Federal income tax withheld", needles: ["federal income tax withheld", "box 4"] },
  { box: "7", label: "Foreign tax paid", needles: ["foreign tax paid", "box 7"] },
];

const SPECS_BY_KIND: ReadonlyMap<TaxFormKind, readonly BoxSpec[]> = new Map([
  ["1099-nec", NEC_SPECS],
  ["1099-misc", MISC_SPECS],
  ["1099-int", INT_SPECS],
  ["1099-div", DIV_SPECS],
]);

/** Parses a supported 1099 variant. */
export function parse1099(text: string, kind: TaxFormKind): ParsedTaxForm {
  const specs = SPECS_BY_KIND.get(kind) ?? [];
  const taxYear = extractTaxYear(text);
  const payerName = extractLabeledName(text, ["payer name", "payer:"]);
  const recipientName = extractLabeledName(text, ["recipient name", "recipient:"]);
  const payerTin = findMaskedEin(text);
  const recipientTin = findMaskedSsn(text);
  return {
    kind,
    boxes: extractBoxes(text, specs),
    ...(taxYear !== undefined ? { taxYear } : {}),
    ...(payerName !== undefined ? { payerName } : {}),
    ...(recipientName !== undefined ? { recipientName } : {}),
    ...(payerTin !== undefined ? { payerTin } : {}),
    ...(recipientTin !== undefined ? { recipientTin } : {}),
  };
}
