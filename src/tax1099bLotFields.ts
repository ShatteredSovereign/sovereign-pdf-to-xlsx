/**
 * Field helpers for multi-lot Form 1099-B extraction.
 *
 * @packageDocumentation
 */
import { collectDates } from "./bankDateMatch.js";
import { findMoneyTokens } from "./moneyTokens.js";
import { formatIsoDate, normalizeIsoDate } from "./normalizers.js";
import { applyLotMoney, assignPositionalMoney, inlineLotCutIndex } from "./tax1099bLotMoney.js";
import { isRocBasisAdjustmentLine } from "./tax1099bRoc.js";
import { applyMunicipalMarker, applyMunicipalSection, isMunicipalTaxExemptText } from "./tax1099bMuni.js";
import { isSummaryLine, type SummaryMoneyCol } from "./tax1099bSummary.js";
import type { Tax1099BLot } from "./taxTypes.js";

export { applyMunicipalMarker, isMunicipalTaxExemptText };

export { isSummaryLine };

/** Mutable draft of one 1099-B lot while lines are scanned. */
export interface LotDraft {
  description?: string;
  cusip?: string;
  symbol?: string;
  dateAcquired?: string;
  dateSold?: string;
  proceedsCents?: number;
  basisCents?: number;
  rocBasisAdjustmentCents?: number;
  washSaleCents?: number;
  marketDiscountCents?: number;
  term?: "short-term" | "long-term";
  covered?: boolean;
  isMunicipalTaxExempt?: boolean;
}

/** Running short-term/long-term and covered/noncovered section context. */
export interface SectionState {
  term?: "short-term" | "long-term";
  covered?: boolean;
  municipal?: boolean;
  columns?: readonly SummaryMoneyCol[];
}

/** True when a line contains a case-insensitive needle. */
export function lineHas(line: string, needle: string): boolean {
  return line.toLowerCase().includes(needle);
}

/** True when a line starts a labeled 1099-B lot block. */
export function isLotStart(line: string): boolean {
  if (isSummaryLine(line)) return false;
  return lineHas(line, "description of property") || lineHas(line, "box 1a") || lineHas(line, "lot ");
}

function isoFromMatched(raw: string, year: number | null, month: number, day: number): string | undefined {
  if (year !== null) return formatIsoDate(year, month, day) ?? undefined;
  return normalizeIsoDate(raw) ?? undefined;
}

/** Collects ISO dates found on a statement line. */
export function datesOnLine(line: string): string[] {
  return collectDates(line)
    .map((d) => isoFromMatched(d.raw, d.year, d.month, d.day))
    .filter((d): d is string => d !== undefined);
}

/** Returns text after the first matching label needle. */
export function textAfterNeedles(line: string, needles: readonly string[]): string | undefined {
  const lower = line.toLowerCase();
  for (const needle of needles) {
    const idx = lower.indexOf(needle);
    if (idx === -1) continue;
    const value = line.slice(idx + needle.length).replace(/^[:\s]+/, "").trim();
    if (value !== "") return value;
  }
  return undefined;
}

function readCusip(text: string): string | undefined {
  const lower = text.toLowerCase();
  const idx = lower.indexOf("cusip");
  if (idx === -1) return undefined;
  const token = text.slice(idx + 5).replace(/^[:\s]+/, "").trim().split(/\s+/)[0];
  return token !== undefined && token.length === 9 ? token.toUpperCase() : undefined;
}

function readSymbol(text: string): string | undefined {
  const labeled = textAfterNeedles(text, ["symbol", "ticker"]);
  if (labeled !== undefined) return labeled.split(/\s+/)[0]?.toUpperCase();
  return undefined;
}

function applyTerm(line: string, state: SectionState): void {
  const lower = line.toLowerCase();
  if (lower.includes("short-term") || lower.includes("short term")) state.term = "short-term";
  if (lower.includes("long-term") || lower.includes("long term")) state.term = "long-term";
}

function applyCovered(line: string, state: SectionState): void {
  const lower = line.toLowerCase();
  if (lower.includes("noncovered") || lower.includes("non-covered") || lower.includes("basis is not reported")) {
    state.covered = false;
    return;
  }
  if (lower.includes("covered") || lower.includes("basis is reported")) state.covered = true;
}

/** Updates holding-period and covered/noncovered context from a section header. */
export function applyTermCovered(line: string, state: SectionState): void {
  applyTerm(line, state);
  applyCovered(line, state);
  applyMunicipalSection(line, state);
}

function hasLetter(line: string): boolean {
  for (const ch of line) {
    const lower = ch.toLowerCase();
    if (lower >= "a" && lower <= "z") return true;
  }
  return false;
}

/** True when a date-less line is a single-line 1099-B lot with proceeds and basis. */
export function isInlineLotLine(line: string): boolean {
  if (isSummaryLine(line) || isLotStart(line) || isRocBasisAdjustmentLine(line)) return false;
  if (datesOnLine(line).length >= 2) return false;
  return findMoneyTokens(line).length >= 2 && hasLetter(line);
}

/** Applies labeled or positional money fields from one date-less inline lot line. */
export function applyInlineLot(draft: LotDraft, line: string, columns?: readonly SummaryMoneyCol[]): void {
  const cut = inlineLotCutIndex(line);
  const description = (cut <= 0 ? line : line.slice(0, cut)).trim();
  if (description !== "") draft.description = description;
  applyLotLabel(draft, line);
  if (draft.proceedsCents === undefined || draft.basisCents === undefined) {
    assignPositionalMoney(draft, findMoneyTokens(line), columns);
  }
  if (draft.washSaleCents === undefined) draft.washSaleCents = 0;
}

function assignLotDate(draft: LotDraft, line: string, needles: readonly string[], key: "dateAcquired" | "dateSold"): void {
  const raw = textAfterNeedles(line, needles);
  if (raw === undefined) return;
  const iso = normalizeIsoDate(raw) ?? datesOnLine(raw)[0];
  if (iso !== undefined) draft[key] = iso;
}

/** Copies CUSIP and ticker identifiers from a lot line. */
export function assignLotIds(draft: LotDraft, line: string): void {
  const cusip = readCusip(line);
  if (cusip !== undefined) draft.cusip = cusip;
  const symbol = readSymbol(line);
  if (symbol !== undefined) draft.symbol = symbol;
}

/** Applies labeled 1099-B fields from one statement line onto a lot draft. */
export function applyLotLabel(draft: LotDraft, line: string): void {
  const desc = textAfterNeedles(line, ["description of property", "box 1a"]);
  if (desc !== undefined) draft.description = desc;
  assignLotDate(draft, line, ["date acquired", "box 1b"], "dateAcquired");
  assignLotDate(draft, line, ["date sold", "box 1c"], "dateSold");
  applyLotMoney(draft, line);
  assignLotIds(draft, line);
  if (isMunicipalTaxExemptText(line) || isMunicipalTaxExemptText(draft.description ?? "")) {
    draft.isMunicipalTaxExempt = true;
  }
}

function assignDefined<K extends keyof Tax1099BLot>(
  target: { -readonly [P in keyof Tax1099BLot]: Tax1099BLot[P] },
  key: K,
  value: Tax1099BLot[K] | undefined,
): void {
  if (value !== undefined) target[key] = value;
}

function draftIsEmpty(draft: LotDraft): boolean {
  return draft.proceedsCents === undefined && draft.basisCents === undefined && draft.description === undefined;
}

function assignLotIdentity(lot: { -readonly [P in keyof Tax1099BLot]: Tax1099BLot[P] }, draft: LotDraft): void {
  assignDefined(lot, "description", draft.description);
  assignDefined(lot, "cusip", draft.cusip);
  assignDefined(lot, "symbol", draft.symbol);
  assignDefined(lot, "dateAcquired", draft.dateAcquired);
  assignDefined(lot, "dateSold", draft.dateSold);
}

function assignLotAmounts(lot: { -readonly [P in keyof Tax1099BLot]: Tax1099BLot[P] }, draft: LotDraft): void {
  assignDefined(lot, "proceedsCents", draft.proceedsCents);
  assignDefined(lot, "basisCents", draft.basisCents);
  assignDefined(lot, "rocBasisAdjustmentCents", draft.rocBasisAdjustmentCents);
  assignDefined(lot, "washSaleCents", draft.washSaleCents ?? 0);
  assignDefined(lot, "marketDiscountCents", draft.marketDiscountCents);
}

function assignLotFlags(
  lot: { -readonly [P in keyof Tax1099BLot]: Tax1099BLot[P] },
  draft: LotDraft,
  state: SectionState,
): void {
  assignDefined(lot, "term", draft.term ?? state.term);
  assignDefined(lot, "covered", draft.covered ?? state.covered);
  if (draft.isMunicipalTaxExempt === true || state.municipal === true) lot.isMunicipalTaxExempt = true;
}

/** Finalizes a lot draft, computing gain/loss and inheriting section context. */
export function finishLot(draft: LotDraft, state: SectionState): Tax1099BLot | undefined {
  if (draftIsEmpty(draft)) return undefined;
  const lot: { -readonly [P in keyof Tax1099BLot]: Tax1099BLot[P] } = {
    gainLossCents: (draft.proceedsCents ?? 0) - (draft.basisCents ?? 0) + (draft.washSaleCents ?? 0),
  };
  assignLotIdentity(lot, draft);
  assignLotAmounts(lot, draft);
  assignLotFlags(lot, draft, state);
  return lot;
}
