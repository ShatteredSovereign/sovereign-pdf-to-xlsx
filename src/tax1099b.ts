/**
 * Deterministic Form 1099-B parser (proceeds, basis, wash sale, term, lots).
 *
 * @packageDocumentation
 */
import { extractBoxes, type BoxSpec } from "./taxBoxes.js";
import { extractLabeledName, extractTaxYear } from "./taxDetect.js";
import { isMunicipalTaxExemptText } from "./tax1099bLotFields.js";
import { parse1099BLots, parse1099BSummary } from "./tax1099bLots.js";
import { findMaskedEin, findMaskedSsn } from "./tinMask.js";
import type { ParsedTaxForm, Tax1099BLot, Tax1099BSummary, TaxFormBox } from "./taxTypes.js";

const B_SPECS: readonly BoxSpec[] = [
  { box: "1a", label: "Description of property", needles: ["description of property", "box 1a"] },
  { box: "1b", label: "Date acquired", needles: ["date acquired", "box 1b"] },
  { box: "1c", label: "Date sold or disposed", needles: ["date sold", "box 1c"] },
  { box: "1d", label: "Proceeds", needles: ["proceeds", "box 1d"] },
  { box: "1e", label: "Cost or other basis", needles: ["cost or other basis", "cost basis", "box 1e"] },
  { box: "1f", label: "Accrued market discount", needles: ["accrued market discount", "market discount", "box 1f"] },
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

function sumLots(lots: readonly Tax1099BLot[], key: "proceedsCents" | "basisCents" | "washSaleCents" | "marketDiscountCents"): number {
  let total = 0;
  for (const lot of lots) total += lot[key] ?? 0;
  return total;
}

function upsertAmount(boxes: TaxFormBox[], box: string, label: string, amountCents: number): void {
  const idx = boxes.findIndex((b) => b.box === box);
  const next: TaxFormBox = { box, label, amountCents };
  if (idx === -1) boxes.push(next);
  else boxes[idx] = next;
}

function applyLotTotals(boxes: TaxFormBox[], lots: readonly Tax1099BLot[], summary: Tax1099BSummary | undefined): void {
  if (lots.length === 0) return;
  upsertAmount(boxes, "1d", "Proceeds", summary?.proceedsCents ?? sumLots(lots, "proceedsCents"));
  upsertAmount(boxes, "1e", "Cost or other basis", summary?.basisCents ?? sumLots(lots, "basisCents"));
  upsertWashTotal(boxes, lots);
  upsertDiscountTotal(boxes, lots);
  if (summary?.gainLossCents !== undefined) upsertAmount(boxes, "gain", "Gain or loss", summary.gainLossCents);
}

function upsertDiscountTotal(boxes: TaxFormBox[], lots: readonly Tax1099BLot[]): void {
  const discount = sumLots(lots, "marketDiscountCents");
  if (discount === 0 && !lots.some((lot) => lot.marketDiscountCents !== undefined)) return;
  upsertAmount(boxes, "1f", "Accrued market discount", discount);
}

function upsertWashTotal(boxes: TaxFormBox[], lots: readonly Tax1099BLot[]): void {
  const wash = sumLots(lots, "washSaleCents");
  if (wash === 0 && !lots.some((lot) => lot.washSaleCents !== undefined)) return;
  upsertAmount(boxes, "1g", "Wash sale loss disallowed", wash);
}

function boxAmount(boxes: readonly TaxFormBox[], box: string): number | undefined {
  return boxes.find((b) => b.box === box)?.amountCents;
}

function assignLotField<K extends keyof Tax1099BLot>(
  lot: { -readonly [P in keyof Tax1099BLot]: Tax1099BLot[P] },
  key: K,
  value: Tax1099BLot[K] | undefined,
): void {
  if (value !== undefined) lot[key] = value;
}

function boxesLackLot(proceeds: number | undefined, basis: number | undefined, description: string | undefined): boolean {
  return proceeds === undefined && basis === undefined && description === undefined;
}

function assignLotTerm(lot: { -readonly [P in keyof Tax1099BLot]: Tax1099BLot[P] }, text: string): void {
  const term = termBox(text)?.text;
  if (term === "short-term" || term === "long-term") lot.term = term;
}

function synthesizeLot(boxes: readonly TaxFormBox[], text: string): Tax1099BLot | undefined {
  const proceeds = boxAmount(boxes, "1d");
  const basis = boxAmount(boxes, "1e");
  const wash = boxAmount(boxes, "1g");
  const discount = boxAmount(boxes, "1f");
  const description = boxes.find((b) => b.box === "1a")?.text;
  if (boxesLackLot(proceeds, basis, description)) return undefined;
  const lot: { -readonly [P in keyof Tax1099BLot]: Tax1099BLot[P] } = {
    gainLossCents: (proceeds ?? 0) - (basis ?? 0) + (wash ?? 0),
  };
  assignLotField(lot, "description", description);
  assignLotField(lot, "proceedsCents", proceeds);
  assignLotField(lot, "basisCents", basis);
  assignLotField(lot, "washSaleCents", wash);
  assignLotField(lot, "marketDiscountCents", discount);
  assignLotTerm(lot, text);
  if (isMunicipalTaxExemptText(description ?? "")) lot.isMunicipalTaxExempt = true;
  return lot;
}

function resolveLots(parsedLots: readonly Tax1099BLot[], boxes: readonly TaxFormBox[], text: string): Tax1099BLot[] {
  if (parsedLots.length > 0) return [...parsedLots];
  const fallback = synthesizeLot(boxes, text);
  return fallback === undefined ? [] : [fallback];
}

function optionalFormFields(text: string): Pick<ParsedTaxForm, "taxYear" | "payerName" | "recipientName" | "payerTin" | "recipientTin"> {
  const taxYear = extractTaxYear(text);
  const payerName = extractLabeledName(text, ["payer name", "payer:"]);
  const recipientName = extractLabeledName(text, ["recipient name", "recipient:"]);
  const payerTin = findMaskedEin(text);
  const recipientTin = findMaskedSsn(text);
  return {
    ...(taxYear !== undefined ? { taxYear } : {}),
    ...(payerName !== undefined ? { payerName } : {}),
    ...(recipientName !== undefined ? { recipientName } : {}),
    ...(payerTin !== undefined ? { payerTin } : {}),
    ...(recipientTin !== undefined ? { recipientTin } : {}),
  };
}

/** Parses Form 1099-B text into a typed tax-form record. */
export function parse1099B(text: string): ParsedTaxForm {
  const boxes = extractBoxes(text, B_SPECS);
  const term = termBox(text);
  if (term !== undefined) boxes.push(term);
  const lots = resolveLots(parse1099BLots(text), boxes, text);
  const summary = parse1099BSummary(text);
  applyLotTotals(boxes, lots, summary);
  return {
    kind: "1099-b",
    boxes,
    ...(lots.length > 0 ? { lots } : {}),
    ...(summary !== undefined ? { lotSummary: summary } : {}),
    ...optionalFormFields(text),
  };
}
