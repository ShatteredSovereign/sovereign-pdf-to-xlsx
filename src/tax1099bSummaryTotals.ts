/**
 * Year-end Form 1099-B summary total parsing for proceeds, basis, and gain/loss.
 *
 * @packageDocumentation
 */
import { parseMoneyToCents } from "./moneyCents.js";
import { findMoneyTokens } from "./moneyTokens.js";
import { isRocBasisAdjustmentLine } from "./tax1099bRoc.js";
import { isSummaryLine, readMoneyColumns, type SummaryMoneyCol } from "./tax1099bSummary.js";
import type { Tax1099BSummary } from "./taxTypes.js";

interface SummaryScan {
  columns?: SummaryMoneyCol[] | undefined;
  labeledProceeds?: number | undefined;
  labeledBasis?: number | undefined;
  labeledGain?: number | undefined;
  tableProceeds?: number | undefined;
  tableBasis?: number | undefined;
  tableGain?: number | undefined;
}

function phraseIndex(lower: string, phrases: readonly string[]): number {
  let best = -1;
  for (const phrase of phrases) {
    const idx = lower.indexOf(phrase);
    if (idx === -1) continue;
    if (best === -1 || idx < best) best = idx;
  }
  return best;
}

function moneyAfterPhrases(line: string, phrases: readonly string[]): number | undefined {
  const idx = phraseIndex(line.toLowerCase(), phrases);
  if (idx === -1) return undefined;
  const token = findMoneyTokens(line.slice(idx))[0];
  if (token === undefined) return undefined;
  return parseMoneyToCents(token) ?? undefined;
}

function isWashSaleOnly(line: string): boolean {
  const lower = line.toLowerCase();
  return (lower.includes("wash") || lower.includes("1g")) && !lower.includes("gain");
}

function labeledSummaryValue(line: string, phrases: readonly string[], skipWash: boolean): number | undefined {
  if (!isSummaryLine(line)) return undefined;
  if (skipWash && isWashSaleOnly(line)) return undefined;
  return moneyAfterPhrases(line, phrases);
}

function centsAt(tokens: readonly string[], index: number): number | undefined {
  const token = tokens[index];
  if (token === undefined) return undefined;
  return parseMoneyToCents(token) ?? undefined;
}

function defaultGainIndex(tokenCount: number): number {
  return tokenCount >= 4 ? 3 : 2;
}

function tableIndex(columns: readonly SummaryMoneyCol[] | undefined, col: SummaryMoneyCol, tokenCount: number): number {
  if (columns !== undefined) {
    const idx = columns.indexOf(col);
    if (idx !== -1) return idx;
  }
  if (col === "proceeds") return 0;
  if (col === "basis") return 1;
  if (col === "gain") return defaultGainIndex(tokenCount);
  return -1;
}

function assignTableTotals(
  line: string,
  columns: readonly SummaryMoneyCol[] | undefined,
): { proceeds?: number; basis?: number; gain?: number } | undefined {
  if (!isSummaryLine(line)) return undefined;
  const tokens = findMoneyTokens(line);
  if (tokens.length < 3) return undefined;
  const proceeds = centsAt(tokens, tableIndex(columns, "proceeds", tokens.length));
  const basis = centsAt(tokens, tableIndex(columns, "basis", tokens.length));
  const gain = centsAt(tokens, tableIndex(columns, "gain", tokens.length));
  return {
    ...(proceeds !== undefined ? { proceeds } : {}),
    ...(basis !== undefined ? { basis } : {}),
    ...(gain !== undefined ? { gain } : {}),
  };
}

function scanLabeled(scan: SummaryScan, line: string): void {
  scan.labeledProceeds = labeledSummaryValue(line, ["proceeds"], false) ?? scan.labeledProceeds;
  scan.labeledBasis = labeledSummaryValue(line, ["cost or other basis", "cost basis", "basis"], false) ?? scan.labeledBasis;
  scan.labeledGain = labeledSummaryValue(line, ["gain/loss", "gain or loss", "gain"], true) ?? scan.labeledGain;
}

function scanTable(scan: SummaryScan, line: string): void {
  const row = assignTableTotals(line, scan.columns);
  scan.tableProceeds = row?.proceeds ?? scan.tableProceeds;
  scan.tableBasis = row?.basis ?? scan.tableBasis;
  scan.tableGain = row?.gain ?? scan.tableGain;
}

function scanSummaryLine(scan: SummaryScan, line: string): void {
  if (isRocBasisAdjustmentLine(line)) return;
  scan.columns = readMoneyColumns(line) ?? scan.columns;
  scanLabeled(scan, line);
  scanTable(scan, line);
}

function hasAnyAmount(proceeds: number | undefined, basis: number | undefined, gain: number | undefined): boolean {
  return proceeds !== undefined || basis !== undefined || gain !== undefined;
}

function summaryFromScan(scan: SummaryScan): Tax1099BSummary | undefined {
  const proceedsCents = scan.labeledProceeds ?? scan.tableProceeds;
  const basisCents = scan.labeledBasis ?? scan.tableBasis;
  const gainLossCents = scan.labeledGain ?? scan.tableGain;
  if (!hasAnyAmount(proceedsCents, basisCents, gainLossCents)) return undefined;
  return {
    ...(proceedsCents !== undefined ? { proceedsCents } : {}),
    ...(basisCents !== undefined ? { basisCents } : {}),
    ...(gainLossCents !== undefined ? { gainLossCents } : {}),
  };
}

/** Reads reported 1099-B summary proceeds, basis, and gain/loss totals. */
export function parseReported1099BSummary(text: string): Tax1099BSummary | undefined {
  const scan: SummaryScan = {};
  for (const line of text.split(/\r?\n/)) scanSummaryLine(scan, line);
  return summaryFromScan(scan);
}
