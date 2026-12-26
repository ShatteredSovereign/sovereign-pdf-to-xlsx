/**
 * Integer-cent bank-statement running-balance and period tie-out.
 *
 * @packageDocumentation
 */
import { isBankStatementTable } from "./bankHeaders.js";
import { duplicateWarnings, findDuplicateTransactions } from "./bankDuplicates.js";
import { isPendingOrMemoRow, postedRows } from "./bankPending.js";
import { addCents, numberToCents, subCents } from "./moneyCents.js";
import type { ExtractedDocument, ExtractedRow, ExtractedTable } from "./types.js";
import type { BankReconciliation, DuplicateTransaction, PeriodTieOut, RunningBalanceCheck } from "./bankTypes.js";

export {
  RECONCILIATION_INCOMPLETE,
  RECONCILIATION_MISMATCH,
  applyReconciliationGate,
  assertReconciliationAllowsEmit,
  reconciliationFailed,
} from "./reconcileGate.js";

interface FlowTotals {
  creditsCents: number;
  debitsCents: number;
}

function centsOrZero(value: number | undefined): number {
  if (value === undefined) return 0;
  return numberToCents(value) ?? 0;
}

function rowDeltaCents(row: ExtractedRow): number | null {
  if (row.amount !== undefined) {
    return numberToCents(row.amount);
  }
  if (row.debit !== undefined || row.credit !== undefined) {
    return subCents(centsOrZero(row.credit), centsOrZero(row.debit));
  }
  return null;
}

function addFlow(totals: FlowTotals, row: ExtractedRow): void {
  if (row.credit !== undefined) totals.creditsCents = addCents(totals.creditsCents, centsOrZero(row.credit));
  if (row.debit !== undefined) totals.debitsCents = addCents(totals.debitsCents, centsOrZero(row.debit));
  if (row.amount !== undefined && row.credit === undefined && row.debit === undefined) {
    const cents = centsOrZero(row.amount);
    if (cents >= 0) totals.creditsCents = addCents(totals.creditsCents, cents);
    else totals.debitsCents = addCents(totals.debitsCents, -cents);
  }
}

function inferOpeningCents(table: ExtractedTable, posted: readonly ExtractedRow[]): number | null {
  if (table.openingBalance !== undefined) {
    return numberToCents(table.openingBalance);
  }
  const first = posted[0];
  if (first?.balance === undefined) return null;
  const delta = rowDeltaCents(first);
  const stated = numberToCents(first.balance);
  if (delta === null || stated === null) return null;
  return subCents(stated, delta);
}

function checkRow(
  row: ExtractedRow,
  priorCents: number,
): { check: RunningBalanceCheck | null; nextPrior: number } {
  const delta = rowDeltaCents(row);
  if (delta === null) {
    return { check: null, nextPrior: priorCents };
  }
  const expected = addCents(priorCents, delta);
  const stated = row.balance !== undefined ? numberToCents(row.balance) : null;
  const matched = stated === null || stated === expected;
  const check: RunningBalanceCheck = {
    rowIndex: row.rowIndex,
    priorCents,
    deltaCents: delta,
    expectedCents: expected,
    matched,
    ...(row.citation?.page !== undefined ? { page: row.citation.page } : {}),
    ...(stated !== null ? { statedCents: stated } : {}),
  };
  return { check, nextPrior: stated ?? expected };
}

function inferClosingCents(table: ExtractedTable, posted: readonly ExtractedRow[]): number | null {
  if (table.closingBalance !== undefined) {
    return numberToCents(table.closingBalance);
  }
  const last = posted[posted.length - 1];
  return last?.balance !== undefined ? numberToCents(last.balance) : null;
}

function buildPeriod(
  table: ExtractedTable,
  openingCents: number,
  totals: FlowTotals,
  posted: readonly ExtractedRow[],
): PeriodTieOut {
  const computed = subCents(addCents(openingCents, totals.creditsCents), totals.debitsCents);
  const stated = inferClosingCents(table, posted);
  const discrepancy = stated === null ? 0 : subCents(stated, computed);
  return {
    openingCents,
    creditsCents: totals.creditsCents,
    debitsCents: totals.debitsCents,
    computedClosingCents: computed,
    discrepancyCents: discrepancy,
    balanced: stated !== null && discrepancy === 0,
    ...(stated !== null ? { statedClosingCents: stated } : {}),
  };
}

function firstBreak(checks: readonly RunningBalanceCheck[]): RunningBalanceCheck | undefined {
  return checks.find((c) => !c.matched);
}

function pickDiscrepancy(period: PeriodTieOut, broken: RunningBalanceCheck | undefined): number {
  if (period.discrepancyCents !== 0) return period.discrepancyCents;
  if (broken?.statedCents === undefined) return 0;
  return subCents(broken.statedCents, broken.expectedCents);
}

function notApplicable(): BankReconciliation {
  return {
    balanced: true,
    discrepancyCents: 0,
    status: "not_applicable",
    period: null,
    rowChecks: [],
  };
}

function incomplete(tableId: string, checks: readonly RunningBalanceCheck[]): BankReconciliation {
  return {
    balanced: false,
    discrepancyCents: 0,
    status: "incomplete",
    period: null,
    rowChecks: checks,
    tableId,
  };
}

function pendingWarnings(table: ExtractedTable): string[] {
  const pending = table.rows.filter((row) => isPendingOrMemoRow(row));
  if (pending.length === 0) return [];
  const indexes = pending.map((row) => String(row.rowIndex)).join(",");
  return [`Excluded ${String(pending.length)} PENDING/memo row(s) from posted tie-out (rows ${indexes}).`];
}

function attachDiagnostics(
  rec: BankReconciliation,
  table: ExtractedTable,
  duplicates: readonly DuplicateTransaction[],
): BankReconciliation {
  const warnings = [...pendingWarnings(table), ...duplicateWarnings(duplicates)];
  return {
    ...rec,
    ...(duplicates.length > 0 ? { duplicates } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}

interface FinishReconcileInput {
  readonly table: ExtractedTable;
  readonly opening: number;
  readonly totals: FlowTotals;
  readonly checks: readonly RunningBalanceCheck[];
  readonly posted: readonly ExtractedRow[];
}

function finishReconcile(input: FinishReconcileInput): BankReconciliation {
  const period = buildPeriod(input.table, input.opening, input.totals, input.posted);
  const broken = firstBreak(input.checks);
  const balanced = period.balanced && broken === undefined;
  const discrepancyCents = pickDiscrepancy(period, broken);
  return {
    balanced,
    discrepancyCents,
    status: balanced ? "balanced" : "discrepancy",
    period,
    rowChecks: input.checks,
    tableId: input.table.id,
    ...(broken !== undefined ? { offendingRowIndex: broken.rowIndex } : {}),
    ...(broken?.page !== undefined ? { offendingPage: broken.page } : {}),
  };
}

/**
 * Reconciles a stitched bank-statement table with exact integer-cent math.
 */
export function reconcileBankStatementTable(table: ExtractedTable): BankReconciliation {
  if (!isBankStatementTable(table)) {
    return notApplicable();
  }
  const posted = postedRows(table.rows);
  const opening = inferOpeningCents(table, posted);
  const totals: FlowTotals = { creditsCents: 0, debitsCents: 0 };
  const checks: RunningBalanceCheck[] = [];
  let prior = opening ?? 0;
  for (const row of posted) {
    addFlow(totals, row);
    if (opening === null) continue;
    const stepped = checkRow(row, prior);
    if (stepped.check !== null) checks.push(stepped.check);
    prior = stepped.nextPrior;
  }
  const duplicates = findDuplicateTransactions(table.rows);
  if (opening === null) {
    return attachDiagnostics(incomplete(table.id, checks), table, duplicates);
  }
  return attachDiagnostics(finishReconcile({ table, opening, totals, checks, posted }), table, duplicates);
}

/**
 * Reconciles the first bank-statement table in a document.
 */
export function reconcileBankStatement(doc: ExtractedDocument): BankReconciliation {
  const table = doc.tables.find((t) => isBankStatementTable(t));
  return table === undefined ? notApplicable() : reconcileBankStatementTable(table);
}
