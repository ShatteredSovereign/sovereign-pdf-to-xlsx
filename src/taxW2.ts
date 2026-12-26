/**
 * Deterministic Form W-2 parser (boxes 1-20 plus masked TINs).
 *
 * @packageDocumentation
 */
import { parseMoneyToCents } from "./moneyCents.js";
import { findMoneyTokens } from "./moneyTokens.js";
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
  { box: "14", label: "Other", needles: ["box 14"] },
  { box: "15", label: "State / Employer's state ID", needles: ["employer's state id", "box 15"] },
  { box: "16", label: "State wages, tips, etc.", needles: ["state wages", "box 16"] },
  { box: "17", label: "State income tax", needles: ["state income tax", "box 17"] },
  { box: "18", label: "Local wages, tips, etc.", needles: ["local wages", "box 18"] },
  { box: "19", label: "Local income tax", needles: ["local income tax", "box 19"] },
  { box: "20", label: "Locality name", needles: ["locality name", "box 20"] },
];

const BOX12_IDS: readonly string[] = ["12a", "12b", "12c", "12d"];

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

function isLetterChar(ch: string | undefined): boolean {
  if (ch === undefined) return false;
  const lower = ch.toLowerCase();
  return lower >= "a" && lower <= "z";
}

function skipBox12Lead(line: string, start: number): number {
  let i = start;
  while (line[i] === " " || line[i] === ":" || line[i] === "-") i += 1;
  if (line.slice(i, i + 4).toLowerCase() === "code") {
    i += 4;
    while (line[i] === " " || line[i] === ":") i += 1;
  }
  return i;
}

function box12Code(line: string, box: string): string | undefined {
  const at = line.toLowerCase().indexOf(box);
  if (at === -1) return undefined;
  const i = skipBox12Lead(line, at + box.length);
  if (!isLetterChar(line[i])) return undefined;
  return readBox12Letters(line, i);
}

function readBox12Letters(line: string, i: number): string | undefined {
  const first = line[i] ?? "";
  const second = line[i + 1];
  if (isLetterChar(second) && !isLetterChar(line[i + 2])) return `${first}${second ?? ""}`.toUpperCase();
  return isLetterChar(second) ? undefined : first.toUpperCase();
}

function parseBox12Line(line: string, box: string): TaxFormBox {
  const tokens = findMoneyTokens(line);
  const last = tokens[tokens.length - 1];
  const amountCents = last !== undefined ? parseMoneyToCents(last) ?? undefined : undefined;
  const code = box12Code(line, box);
  return {
    box,
    label: "See instructions for box 12",
    ...(amountCents !== undefined ? { amountCents } : {}),
    ...(code !== undefined ? { text: code } : {}),
  };
}

function box12(text: string): TaxFormBox[] {
  const lines = text.split(/\r?\n/);
  const found: TaxFormBox[] = [];
  for (const box of BOX12_IDS) {
    const line = lines.find((ln) => ln.toLowerCase().includes(box));
    if (line !== undefined) found.push(parseBox12Line(line, box));
  }
  return found;
}

/** Parses Form W-2 text into a typed tax-form record. */
export function parseW2(text: string): ParsedTaxForm {
  const boxes = [...extractBoxes(text, W2_SPECS), ...box12(text), ...box13(text)];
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
