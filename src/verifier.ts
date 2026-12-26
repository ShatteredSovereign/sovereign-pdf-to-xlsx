/**
 * Deterministic financial math and invariant verifier.
 *
 * Checks running balances, closing balances, stated column totals,
 * line-item (quantity * rate === amount) math, and extraction confidence.
 *
 * @packageDocumentation
 */
import { DEFAULT_MIN_CONFIDENCE, DEFAULT_PENNY_TOLERANCE, ERROR_FLAG_PENALTY, MAX_FIDELITY_SCORE, WARNING_FLAG_PENALTY } from "./constants.js";
import { addCents, centsToDollars, numberToCents } from "./moneyCents.js";
import { findNonNumericMoneyCells, rowHasNonFiniteNumber } from "./numericGuards.js";
import { checkRunningBalances } from "./verifierBalances.js";
import {
  assertValidOption,
  centsDelta,
  exceedsTolerance,
  pushFlag,
  round2,
  type VerifyContext,
} from "./verifierMath.js";
import type { ExtractedDocument, ExtractedRow, ExtractedTable, MathVerificationResult, ReviewFlag } from "./types.js";

const DECIMAL_PLACES = 2;

/** Options controlling financial math verification tolerances. */
export interface VerifyMathOptions {
  /** Allowed absolute discrepancy in currency units (default 0.01). */
  readonly pennyTolerance?: number;
  /** Minimum row/cell confidence below which a warning is raised (default 0.85). */
  readonly minConfidence?: number;
}

function checkNonFiniteNumbers(table: ExtractedTable, row: ExtractedRow, ctx: VerifyContext): void {
  if (!rowHasNonFiniteNumber(row)) {
    return;
  }
  pushFlag(ctx, {
    code: "NON_FINITE_VALUE",
    severity: "error",
    tableId: table.id,
    rowIndex: row.rowIndex,
    message: `Row ${row.rowIndex} contains a non-finite numeric value (NaN or Infinity).`,
    ...(row.citation !== undefined ? { citation: row.citation } : {}),
  });
}

function checkNonNumericMoneyCells(table: ExtractedTable, row: ExtractedRow, ctx: VerifyContext): void {
  for (const hit of findNonNumericMoneyCells(table, row)) {
    pushFlag(ctx, {
      code: "NON_NUMERIC_VALUE",
      severity: "error",
      tableId: table.id,
      rowIndex: row.rowIndex,
      column: hit.column,
      message: `Row ${row.rowIndex} column "${hit.column}" is not a finite numeric amount (${hit.raw}).`,
      ...(row.citation !== undefined ? { citation: row.citation } : {}),
    });
  }
}

function checkRowConfidence(table: ExtractedTable, row: ExtractedRow, ctx: VerifyContext): void {
  if (row.confidence !== undefined && (!Number.isFinite(row.confidence) || row.confidence < ctx.minConfidence)) {
    pushFlag(ctx, {
      code: "LOW_CONFIDENCE",
      severity: "warning",
      tableId: table.id,
      rowIndex: row.rowIndex,
      message: `Row ${row.rowIndex} extraction confidence (${row.confidence.toFixed(DECIMAL_PLACES)}) is below threshold (${ctx.minConfidence.toFixed(DECIMAL_PLACES)}).`,
      ...(row.citation !== undefined ? { citation: row.citation } : {}),
    });
  }
}

function checkLineItemMath(table: ExtractedTable, row: ExtractedRow, ctx: VerifyContext): void {
  if (row.quantity === undefined || row.rate === undefined || row.amount === undefined) {
    return;
  }
  ctx.checkedLineItems += 1;
  const expected = round2(row.quantity * row.rate);
  const discrepancy = centsDelta(row.amount, expected);
  if (exceedsTolerance(discrepancy, ctx.tolerance)) {
    pushFlag(ctx, {
      code: "LINE_ITEM_MISMATCH",
      severity: "error",
      tableId: table.id,
      rowIndex: row.rowIndex,
      column: "Amount",
      expected,
      actual: row.amount,
      discrepancy,
      message: `Row ${row.rowIndex} line-item math mismatch: ${row.quantity} * ${row.rate} = ${expected.toFixed(DECIMAL_PLACES)}, extracted ${row.amount.toFixed(DECIMAL_PLACES)}.`,
      ...(row.citation !== undefined ? { citation: row.citation } : {}),
    });
  }
}

function sumColumn(table: ExtractedTable, colIndex: number): number {
  let total = 0;
  for (const row of table.rows) {
    const cell = row.cells[colIndex];
    if (cell !== undefined && typeof cell.value === "number" && Number.isFinite(cell.value)) {
      total = addCents(total, numberToCents(cell.value) ?? 0);
    }
  }
  return centsToDollars(total);
}

function checkOneColumnTotal(
  table: ExtractedTable,
  headerName: string,
  statedTotal: number,
  ctx: VerifyContext,
): void {
  const colIndex = table.headers.findIndex(
    (h) => h.trim().toLowerCase() === headerName.trim().toLowerCase(),
  );
  if (colIndex === -1) return;
  ctx.checkedTotals += 1;
  const computed = sumColumn(table, colIndex);
  const discrepancy = centsDelta(computed, statedTotal);
  if (exceedsTolerance(discrepancy, ctx.tolerance)) {
    pushFlag(ctx, {
      code: "COLUMN_TOTAL_MISMATCH",
      severity: "error",
      tableId: table.id,
      column: headerName,
      expected: statedTotal,
      actual: computed,
      discrepancy,
      message: `Column "${headerName}" total mismatch: sum of rows is ${computed.toFixed(DECIMAL_PLACES)}, stated total is ${statedTotal.toFixed(DECIMAL_PLACES)}.`,
      ...(table.citation !== undefined ? { citation: table.citation } : {}),
    });
  }
}

function checkStatedColumnTotals(table: ExtractedTable, ctx: VerifyContext): void {
  if (table.statedColumnTotals === undefined) return;
  for (const [headerName, statedTotal] of Object.entries(table.statedColumnTotals)) {
    checkOneColumnTotal(table, headerName, statedTotal, ctx);
  }
}

function computeFidelityScore(flags: readonly ReviewFlag[]): number {
  let penalty = 0;
  for (const flag of flags) {
    penalty += flag.severity === "error" ? ERROR_FLAG_PENALTY : WARNING_FLAG_PENALTY;
  }
  return Math.max(0, MAX_FIDELITY_SCORE - penalty);
}

/**
 * Verifies all financial math invariants across every table in an ExtractedDocument.
 */
export function verifyDocumentMath(
  doc: ExtractedDocument,
  options: VerifyMathOptions = {},
): MathVerificationResult {
  const ctx: VerifyContext = {
    tolerance: assertValidOption("pennyTolerance", options.pennyTolerance ?? DEFAULT_PENNY_TOLERANCE),
    minConfidence: assertValidOption("minConfidence", options.minConfidence ?? DEFAULT_MIN_CONFIDENCE),
    flags: [],
    checkedRows: 0,
    checkedBalances: 0,
    checkedTotals: 0,
    checkedLineItems: 0,
    nextFlagId: 0,
  };

  for (const table of doc.tables) {
    for (const row of table.rows) {
      ctx.checkedRows += 1;
      checkRowConfidence(table, row, ctx);
      checkNonFiniteNumbers(table, row, ctx);
      checkNonNumericMoneyCells(table, row, ctx);
      checkLineItemMath(table, row, ctx);
    }
    checkRunningBalances(table, ctx);
    checkStatedColumnTotals(table, ctx);
  }

  const fidelityScore = computeFidelityScore(ctx.flags);
  const passed = ctx.flags.every((f) => f.severity !== "error");

  return {
    fidelityScore,
    passed,
    flags: ctx.flags,
    checkedRows: ctx.checkedRows,
    checkedBalances: ctx.checkedBalances,
    checkedTotals: ctx.checkedTotals,
    checkedLineItems: ctx.checkedLineItems,
  };
}
