/**
 * Deterministic Form W-2 parser (boxes 1-20 plus masked TINs).
 *
 * @packageDocumentation
 */
import { extractBoxes, extractCheckbox, type BoxSpec } from "./taxBoxes.js";
import { extractLabeledName, extractTaxYear } from "./taxDetect.js";
import { findMaskedEin, findMaskedSsn } from "./tinMask.js";
import type { ParsedTaxForm, TaxFormBox } from "./taxTypes.js";

const W2_SPECS: readonly BoxSpec[] = [
  { box: "1", label: "Wages, tips, other compensation", needles: ["wages, tips", "box 1"] },
  { box: "2", label: "Federal income tax withheld", needles: ["federal income tax withheld", "box 2"] },
  { box: "3", label: "Social security wages", needles: ["social security wages", "box 3"] },
  { box: "4", label: "Social security tax withheld", needles: ["social security tax withheld", "box 4"] },
  { box: "5", label: "Medicare wages and tips", needles: ["medicare wages", "box 5"] },
  { box: "6", label: "Medicare tax withheld", needles: ["medicare tax withheld", "box 6"] },
  { box: "7", label: "Social security tips", needles: ["social security tips", "box 7"] },
  { box: "8", label: "Allocated tips", needles: ["allocated tips", "box 8"] },
  { box: "10", label: "Dependent care benefits", needles: ["dependent care", "box 10"] },
  { box: "11", label: "Nonqualified plans", needles: ["nonqualified plans", "box 11"] },
  { box: "12a", label: "See instructions for box 12", needles: ["box 12a", "12a"] },
  { box: "12b", label: "See instructions for box 12", needles: ["box 12b", "12b"] },
  { box: "12c", label: "See instructions for box 12", needles: ["box 12c", "12c"] },
  { box: "12d", label: "See instructions for box 12", needles: ["box 12d", "12d"] },
  { box: "14", label: "Other", needles: ["box 14"] },
  { box: "15", label: "State / Employer's state ID", needles: ["employer's state id", "box 15"] },
  { box: "16", label: "State wages, tips, etc.", needles: ["state wages", "box 16"] },
  { box: "17", label: "State income tax", needles: ["state income tax", "box 17"] },
  { box: "18", label: "Local wages, tips, etc.", needles: ["local wages", "box 18"] },
  { box: "19", label: "Local income tax", needles: ["local income tax", "box 19"] },
  { box: "20", label: "Locality name", needles: ["locality name", "box 20"] },
];

function box13(text: string): TaxFormBox[] {
  const statutory = extractCheckbox(text, "statutory employee");
  const retirement = extractCheckbox(text, "retirement plan");
  const thirdParty = extractCheckbox(text, "third-party sick");
  const boxes: TaxFormBox[] = [];
  if (statutory !== undefined) boxes.push({ box: "13a", label: "Statutory employee", text: statutory });
  if (retirement !== undefined) boxes.push({ box: "13b", label: "Retirement plan", text: retirement });
  if (thirdParty !== undefined) boxes.push({ box: "13c", label: "Third-party sick pay", text: thirdParty });
  return boxes;
}

/** Parses Form W-2 text into a typed tax-form record. */
export function parseW2(text: string): ParsedTaxForm {
  const boxes = [...extractBoxes(text, W2_SPECS), ...box13(text)];
  const taxYear = extractTaxYear(text);
  const payerName = extractLabeledName(text, ["employer name", "employer:"]);
  const recipientName = extractLabeledName(text, ["employee name", "employee:"]);
  const payerTin = findMaskedEin(text);
  const recipientTin = findMaskedSsn(text);
  return {
    kind: "w2",
    boxes,
    ...(taxYear !== undefined ? { taxYear } : {}),
    ...(payerName !== undefined ? { payerName } : {}),
    ...(recipientName !== undefined ? { recipientName } : {}),
    ...(payerTin !== undefined ? { payerTin } : {}),
    ...(recipientTin !== undefined ? { recipientTin } : {}),
  };
}
