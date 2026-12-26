/**
 * Multi-lot Form 1099-B extraction and summary total parsing.
 *
 * @packageDocumentation
 */
import { collectDates } from "./bankDateMatch.js";
import { parseMoneyToCents } from "./moneyCents.js";
import { findMoneyTokens } from "./moneyTokens.js";
import {
  applyLotLabel,
  applyTermCovered,
  assignLotIds,
  datesOnLine,
  finishLot,
  isLotStart,
  isSummaryLine,
  lastMoneyCents,
  lineHas,
  type LotDraft,
  type SectionState,
} from "./tax1099bLotFields.js";
import type { Tax1099BLot, Tax1099BSummary } from "./taxTypes.js";

function tabularDescription(line: string): string {
  const rawDate = collectDates(line)[0]?.raw;
  if (rawDate === undefined) return line.trim();
  const cut = line.indexOf(rawDate);
  return cut <= 0 ? line.trim() : line.slice(0, cut).trim();
}

function assignTabularMoney(draft: LotDraft, tokens: readonly string[]): void {
  const proceeds = parseMoneyToCents(tokens[0] ?? "");
  const basis = parseMoneyToCents(tokens[1] ?? "");
  if (proceeds !== null) draft.proceedsCents = proceeds;
  if (basis !== null) draft.basisCents = basis;
  if (tokens[2] === undefined) return;
  const wash = parseMoneyToCents(tokens[2]);
  if (wash !== null) draft.washSaleCents = wash;
}

function tabularLot(line: string, state: SectionState): Tax1099BLot | undefined {
  if (isSummaryLine(line) || isLotStart(line)) return undefined;
  const dates = datesOnLine(line);
  const tokens = findMoneyTokens(line);
  if (dates.length < 2 || tokens.length < 2) return undefined;
  const draft: LotDraft = { description: tabularDescription(line) };
  if (dates[0] !== undefined) draft.dateAcquired = dates[0];
  if (dates[1] !== undefined) draft.dateSold = dates[1];
  assignTabularMoney(draft, tokens);
  assignLotIds(draft, line);
  return finishLot(draft, state);
}

function pushFinished(lots: Tax1099BLot[], draft: LotDraft | undefined, state: SectionState): void {
  if (draft === undefined) return;
  const lot = finishLot(draft, state);
  if (lot !== undefined) lots.push(lot);
}

/** Extracts every 1099-B lot from labeled blocks or tabular statement rows. */
export function parse1099BLots(text: string): Tax1099BLot[] {
  const lots: Tax1099BLot[] = [];
  const state: SectionState = {};
  let draft: LotDraft | undefined;
  for (const line of text.split(/\r?\n/)) {
    applyTermCovered(line, state);
    if (isLotStart(line)) {
      pushFinished(lots, draft, state);
      draft = {};
      applyLotLabel(draft, line);
      continue;
    }
    if (draft !== undefined && !isSummaryLine(line)) {
      applyLotLabel(draft, line);
      continue;
    }
    const tabular = tabularLot(line, state);
    if (tabular !== undefined) lots.push(tabular);
  }
  pushFinished(lots, draft, state);
  return lots;
}

function summaryAmount(lines: readonly string[], needles: readonly string[]): number | undefined {
  for (const line of lines) {
    if (!isSummaryLine(line)) continue;
    if (!needles.some((n) => lineHas(line, n))) continue;
    const cents = lastMoneyCents(line);
    if (cents !== undefined) return cents;
  }
  return undefined;
}

function assignSummaryField(
  summary: { -readonly [P in keyof Tax1099BSummary]: Tax1099BSummary[P] },
  key: keyof Tax1099BSummary,
  value: number | undefined,
): void {
  if (value !== undefined) summary[key] = value;
}

/** Reads reported 1099-B summary proceeds, basis, and gain/loss totals. */
export function parse1099BSummary(text: string): Tax1099BSummary | undefined {
  const lines = text.split(/\r?\n/);
  const proceedsCents = summaryAmount(lines, ["proceeds"]);
  const basisCents = summaryAmount(lines, ["cost", "basis"]);
  const gainLossCents = summaryAmount(lines, ["gain", "loss"]);
  if (proceedsCents === undefined && basisCents === undefined && gainLossCents === undefined) {
    return undefined;
  }
  const summary: { -readonly [P in keyof Tax1099BSummary]: Tax1099BSummary[P] } = {};
  assignSummaryField(summary, "proceedsCents", proceedsCents);
  assignSummaryField(summary, "basisCents", basisCents);
  assignSummaryField(summary, "gainLossCents", gainLossCents);
  return summary;
}
