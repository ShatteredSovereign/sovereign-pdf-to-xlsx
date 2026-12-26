/**
 * Deterministic Schedule K-1 parsers for Forms 1065 and 1120-S.
 *
 * @packageDocumentation
 */
import { extractBoxes, type BoxSpec } from "./taxBoxes.js";
import { extractLabeledName, extractTaxYear } from "./taxDetect.js";
import { findMaskedEin, findMaskedSsn } from "./tinMask.js";
import type { ParsedTaxForm, TaxFormKind } from "./taxTypes.js";

type K1SpecRow = readonly [box: string, label: string, needles: readonly string[]];

function specFromRow(row: K1SpecRow): BoxSpec {
  return { box: row[0], label: row[1], needles: row[2] };
}

const K1_1065_ROWS: readonly K1SpecRow[] = [
  ["1", "Ordinary business income (loss)", ["ordinary business income", "box 1"]],
  ["2", "Net rental real estate income (loss)", ["net rental real estate", "box 2"]],
  ["3", "Other net rental income (loss)", ["other net rental", "box 3"]],
  ["4", "Guaranteed payments", ["box 4"]],
  ["4a", "Guaranteed payments for services", ["guaranteed payments for services"]],
  ["4b", "Guaranteed payments for capital", ["guaranteed payments for capital"]],
  ["4c", "Total guaranteed payments", ["total guaranteed payments"]],
  ["5", "Interest income", ["interest income", "box 5"]],
  ["6", "Dividends", ["box 6"]],
  ["6a", "Ordinary dividends", ["ordinary dividends", "box 6a"]],
  ["6b", "Qualified dividends", ["qualified dividends", "box 6b"]],
  ["7", "Royalties", ["royalties", "box 7"]],
  ["8", "Net short-term capital gain (loss)", ["net short-term capital", "box 8"]],
  ["9", "Net long-term capital gain (loss)", ["box 9"]],
  ["9a", "Net long-term capital gain (loss)", ["net long-term capital", "box 9a"]],
  ["10", "Net section 1231 gain (loss)", ["section 1231", "box 10"]],
  ["11", "Other income (loss)", ["other income", "box 11"]],
  ["12", "Section 179 deduction", ["section 179", "box 12"]],
  ["13", "Other deductions", ["other deductions", "box 13"]],
  ["14", "Self-employment earnings (loss)", ["self-employment", "box 14"]],
  ["15", "Credits", ["credits", "box 15"]],
  ["16", "Foreign transactions", ["foreign transactions", "box 16"]],
  ["17", "Alternative minimum tax (AMT) items", ["alternative minimum tax", "box 17"]],
  ["18", "Tax-exempt income and nondeductible expenses", ["tax-exempt income", "box 18"]],
  ["19", "Distributions", ["distributions", "box 19"]],
  ["20", "Other information", ["other information", "box 20"]],
];

const K1_1120S_ROWS: readonly K1SpecRow[] = [
  ["1", "Ordinary business income (loss)", ["ordinary business income", "box 1"]],
  ["2", "Net rental real estate income (loss)", ["net rental real estate", "box 2"]],
  ["3", "Other net rental income (loss)", ["other net rental", "box 3"]],
  ["4", "Interest income", ["interest income", "box 4"]],
  ["5a", "Ordinary dividends", ["ordinary dividends", "box 5a"]],
  ["5b", "Qualified dividends", ["qualified dividends", "box 5b"]],
  ["6", "Royalties", ["royalties", "box 6"]],
  ["7", "Net short-term capital gain (loss)", ["net short-term capital", "box 7"]],
  ["8a", "Net long-term capital gain (loss)", ["net long-term capital", "box 8a"]],
  ["9", "Net section 1231 gain (loss)", ["section 1231", "box 9"]],
  ["10", "Other income (loss)", ["other income", "box 10"]],
  ["11", "Section 179 deduction", ["section 179", "box 11"]],
  ["12", "Other deductions", ["other deductions", "box 12"]],
  ["13", "Credits", ["credits", "box 13"]],
  ["14", "Foreign transactions", ["foreign transactions", "box 14"]],
  ["15", "Alternative minimum tax (AMT) items", ["alternative minimum tax", "box 15"]],
  ["16d", "Distributions", ["distributions", "box 16"]],
  ["17", "Other information", ["other information", "box 17"]],
];

const K1_1065_SPECS: readonly BoxSpec[] = K1_1065_ROWS.map(specFromRow);
const K1_1120S_SPECS: readonly BoxSpec[] = K1_1120S_ROWS.map(specFromRow);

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
