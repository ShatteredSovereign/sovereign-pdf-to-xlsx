/**
 * Multi-lot Form 1099-B extraction and summary total parsing.
 *
 * @packageDocumentation
 */
import { collectDates } from "./bankDateMatch.js";
import { findMoneyTokens } from "./moneyTokens.js";
import { assignPositionalMoney } from "./tax1099bLotMoney.js";
import { isRocBasisAdjustmentLine } from "./tax1099bRoc.js";
import {
  applyInlineLot,
  applyLotLabel,
  applyMunicipalMarker,
  applyTermCovered,
  assignLotIds,
  datesOnLine,
  finishLot,
  isInlineLotLine,
  isLotStart,
  isSummaryLine,
  type LotDraft,
  type SectionState,
} from "./tax1099bLotFields.js";
import { readMoneyColumns } from "./tax1099bSummary.js";
import type { Tax1099BLot } from "./taxTypes.js";

function tabularDescription(line: string): string {
  const rawDate = collectDates(line)[0]?.raw;
  if (rawDate === undefined) return line.trim();
  const cut = line.indexOf(rawDate);
  return cut <= 0 ? line.trim() : line.slice(0, cut).trim();
}

function assignTabularMoney(draft: LotDraft, tokens: readonly string[], state: SectionState): void {
  assignPositionalMoney(draft, tokens, state.columns);
}

function tabularLot(line: string, state: SectionState): Tax1099BLot | undefined {
  if (isSummaryLine(line) || isLotStart(line) || isRocBasisAdjustmentLine(line)) return undefined;
  const dates = datesOnLine(line);
  const tokens = findMoneyTokens(line);
  if (dates.length < 2 || tokens.length < 2) return undefined;
  const draft: LotDraft = { description: tabularDescription(line) };
  if (dates[0] !== undefined) draft.dateAcquired = dates[0];
  if (dates[1] !== undefined) draft.dateSold = dates[1];
  assignTabularMoney(draft, tokens, state);
  assignLotIds(draft, line);
  applyMunicipalMarker(draft, line, state);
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
  applyInlineLot(draft, line, state.columns);
  applyMunicipalMarker(draft, line, state);
  return finishLot(draft, state);
}

function cloneState(state: SectionState): SectionState {
  const next: SectionState = {};
  if (state.term !== undefined) next.term = state.term;
  if (state.covered !== undefined) next.covered = state.covered;
  if (state.municipal !== undefined) next.municipal = state.municipal;
  if (state.columns !== undefined) next.columns = state.columns;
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
  return filled && keepsKnown(state.term, next.term) && keepsKnown(state.covered, next.covered)
    && keepsKnown(state.municipal, next.municipal);
}

function lotContextUnchanged(lot: Tax1099BLot, term: Tax1099BLot["term"], covered: Tax1099BLot["covered"], municipal: boolean): boolean {
  return term === lot.term && covered === lot.covered && municipal === (lot.isMunicipalTaxExempt === true);
}

function inheritLotContext(lot: Tax1099BLot, next: SectionState): Tax1099BLot {
  const term = lot.term ?? next.term;
  const covered = lot.covered ?? next.covered;
  const municipal = lot.isMunicipalTaxExempt === true || next.municipal === true;
  if (lotContextUnchanged(lot, term, covered, municipal)) return lot;
  return {
    ...lot,
    ...(term !== undefined ? { term } : {}),
    ...(covered !== undefined ? { covered } : {}),
    ...(municipal ? { isMunicipalTaxExempt: true } : {}),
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
  if (draft.isMunicipalTaxExempt === undefined && next.municipal === true) draft.isMunicipalTaxExempt = true;
}

function flushOnSectionChange(
  lots: Tax1099BLot[],
  draft: LotDraft | undefined,
  state: SectionState,
  line: string,
): LotDraft | undefined {
  const next = cloneState(state);
  applyTermCovered(line, next);
  if (next.term === state.term && next.covered === state.covered && next.municipal === state.municipal) return draft;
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
  const columns = readMoneyColumns(line);
  if (columns !== undefined) state.columns = columns;
  if (isLotStart(line)) {
    pushFinished(lots, open, state);
    const next: LotDraft = {};
    applyLotLabel(next, line);
    applyMunicipalMarker(next, line, state);
    return next;
  }
  if (open !== undefined && !isSummaryLine(line)) {
    applyLotLabel(open, line);
    applyMunicipalMarker(open, line, state);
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

export { parseReported1099BSummary as parse1099BSummary } from "./tax1099bSummaryTotals.js";
