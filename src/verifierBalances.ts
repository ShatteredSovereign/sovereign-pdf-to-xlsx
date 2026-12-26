/**
 * Running-balance and closing-balance checks using exact integer cents.
 *
 * @packageDocumentation
 */
import { isPendingOrMemoRow } from "./bankPending.js";
import { addCents, centsToDollars, numberToCents } from "./moneyCents.js";
import { centsDelta, exceedsTolerance, pushFlag, rowDelta, type VerifyContext } from "./verifierMath.js";
import type { ExtractedRow, ExtractedTable } from "./types.js";

const DECIMAL_PLACES = 2;

function nextRunningBalance(
  row: ExtractedRow,
  priorBalance: number | undefined,
  delta: number | null,
): number | undefined {
  if (row.balance !== undefined) return row.balance;
  if (priorBalance !== undefined && delta !== null) {
    const prior = numberToCents(priorBalance) ?? 0;
    const step = numberToCents(delta) ?? 0;
    return centsToDollars(addCents(prior, step));
  }
  return priorBalance;
}

function recordBalanceMismatch(
  table: ExtractedTable,
  row: ExtractedRow,
  expected: number,
  ctx: VerifyContext,
): void {
  const actual = row.balance ?? 0;
  const discrepancy = centsDelta(actual, expected);
  if (!exceedsTolerance(discrepancy, ctx.tolerance)) return;
  pushFlag(ctx, {
    code: "BALANCE_MISMATCH",
    severity: "error",
    tableId: table.id,
    rowIndex: row.rowIndex,
    column: "Balance",
    expected,
    actual,
    discrepancy,
    message: `Row ${row.rowIndex} running balance mismatch: expected ${expected.toFixed(DECIMAL_PLACES)}, extracted ${actual.toFixed(DECIMAL_PLACES)} (diff ${discrepancy.toFixed(DECIMAL_PLACES)}).`,
    ...(row.citation !== undefined ? { citation: row.citation } : {}),
  });
}

function verifySingleRowBalance(
  table: ExtractedTable,
  row: ExtractedRow,
  priorBalance: number | undefined,
  ctx: VerifyContext,
): number | undefined {
  const delta = rowDelta(row);
  if (priorBalance !== undefined && delta !== null && row.balance !== undefined) {
    ctx.checkedBalances += 1;
    const prior = numberToCents(priorBalance) ?? 0;
    const step = numberToCents(delta) ?? 0;
    recordBalanceMismatch(table, row, centsToDollars(addCents(prior, step)), ctx);
  }
  return nextRunningBalance(row, priorBalance, delta);
}

function checkClosingBalance(
  table: ExtractedTable,
  computedClosing: number | undefined,
  ctx: VerifyContext,
): void {
  if (table.closingBalance === undefined || computedClosing === undefined) {
    return;
  }
  ctx.checkedBalances += 1;
  const discrepancy = centsDelta(table.closingBalance, computedClosing);
  if (exceedsTolerance(discrepancy, ctx.tolerance)) {
    pushFlag(ctx, {
      code: "CLOSING_BALANCE_MISMATCH",
      severity: "error",
      tableId: table.id,
      column: "Balance",
      expected: computedClosing,
      actual: table.closingBalance,
      discrepancy,
      message: `Table "${table.id}" closing balance mismatch: computed ${computedClosing.toFixed(DECIMAL_PLACES)}, stated ${table.closingBalance.toFixed(DECIMAL_PLACES)}.`,
      ...(table.citation !== undefined ? { citation: table.citation } : {}),
    });
  }
}

/** Verifies row-by-row running balances and the stated closing balance. */
export function checkRunningBalances(table: ExtractedTable, ctx: VerifyContext): void {
  let priorBalance: number | undefined = table.openingBalance;
  for (const row of table.rows) {
    if (isPendingOrMemoRow(row)) continue;
    priorBalance = verifySingleRowBalance(table, row, priorBalance, ctx);
  }
  checkClosingBalance(table, priorBalance, ctx);
}
