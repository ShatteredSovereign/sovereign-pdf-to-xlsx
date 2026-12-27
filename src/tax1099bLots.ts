/**
 * Multi-lot Form 1099-B extraction and summary total parsing.
 *
 * @packageDocumentation
 */
import { collectDates } from "./bankDateMatch.js";
import { parseMoneyToCents } from "./moneyCents.js";
import { findMoneyTokens } from "./moneyTokens.js";
import {
  applyInlineLot,
  applyLotLabel,
  applyTermCovered,
  assignLotIds,
  datesOnLine,
  finishLot,
  isInlineLotLine,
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

function inlineLot(line: string, state: SectionState): Tax1099BLot | undefined {
  if (!isInlineLotLine(line)) return undefined;
  const draft: LotDraft = {};
  applyInlineLot(draft, line);
  return finishLot(draft, state);
}

function cloneState(state: SectionState): SectionState {
  const next: SectionState = {};
  if (state.term !== undefined) next.term = state.term;
  if (state.covered !== undefined) next.covered = state.covered;
  return next;
}

function fillsUnset<T>(prev: T | undefined, next: T | undefined): boolean {
  return prev === undefined && next !== undefined;
}

function keepsKnown<T>(prev: T | undefined, next: T | undefined): boolean {
  return prev === undefined || next === prev;
}

function isLateSectionFill(state: SectionState, next: SectionState): boolean {
  const filled = fillsUnset(state.term, next.term) || fillsUnset(state.covered, next.covered);
  return filled && keepsKnown(state.term, next.term) && keepsKnown(state.covered, next.covered);
}

function inheritLotContext(lot: Tax1099BLot, next: SectionState): Tax1099BLot {
  const term = lot.term ?? next.term;
  const covered = lot.covered ?? next.covered;
  if (term === lot.term && covered === lot.covered) return lot;
  return {
    ...lot,
    ...(term !== undefined ? { term } : {}),
    ...(covered !== undefined ? { covered } : {}),
  };
}

function backfillLotContext(lots: Tax1099BLot[], next: SectionState): void {
  for (let i = 0; i < lots.length; i += 1) {
    const lot = lots[i];
    if (lot !== undefined) lots[i] = inheritLotContext(lot, next);
  }
}

function applyDraftContext(draft: LotDraft, next: SectionState): void {
  if (draft.term === undefined && next.term !== undefined) draft.term = next.term;
  if (draft.covered === undefined && next.covered !== undefined) draft.covered = next.covered;
}

function flushOnSectionChange(
  lots: Tax1099BLot[],
  draft: LotDraft | undefined,
  state: SectionState,
  line: string,
): LotDraft | undefined {
  const next = cloneState(state);
  applyTermCovered(line, next);
  if (next.term === state.term && next.covered === state.covered) return draft;
  if (isLateSectionFill(state, next)) {
    backfillLotContext(lots, next);
    if (draft !== undefined) applyDraftContext(draft, next);
    return draft;
  }
  pushFinished(lots, draft, state);
  return undefined;
}

function consumeLotLine(
  line: string,
  lots: Tax1099BLot[],
  draft: LotDraft | undefined,
  state: SectionState,
): LotDraft | undefined {
  const open = flushOnSectionChange(lots, draft, state, line);
  applyTermCovered(line, state);
  if (isLotStart(line)) {
    pushFinished(lots, open, state);
    const next: LotDraft = {};
    applyLotLabel(next, line);
    return next;
  }
  if (open !== undefined && !isSummaryLine(line)) {
    applyLotLabel(open, line);
    return open;
  }
  const parsed = tabularLot(line, state) ?? inlineLot(line, state);
  if (parsed !== undefined) lots.push(parsed);
  return open;
}

/** Extracts every 1099-B lot from labeled blocks, inline rows, or tabular statement rows. */
export function parse1099BLots(text: string): Tax1099BLot[] {
  const lots: Tax1099BLot[] = [];
  const state: SectionState = {};
  let draft: LotDraft | undefined;
  for (const line of text.split(/\r?\n/)) {
    draft = consumeLotLine(line, lots, draft, state);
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
