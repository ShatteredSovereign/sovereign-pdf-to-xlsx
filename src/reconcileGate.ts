/**
 * Fail-closed posted ending-balance reconciliation gate.
 *
 * @packageDocumentation
 */
import { assertDocumentCalendarDates } from "./calendarDates.js";
import { ERROR_FLAG_PENALTY, MAX_FIDELITY_SCORE, WARNING_FLAG_PENALTY } from "./constants.js";
import type { BankReconciliation } from "./bankTypes.js";
import type { ExtractedDocument, MathVerificationResult, ReviewFlag } from "./types.js";

/** Structured error code emitted when posted ending balance does not tie out. */
export const RECONCILIATION_MISMATCH = "RECONCILIATION_MISMATCH";

/** Structured error code emitted when reconciliation cannot be completed. */
export const RECONCILIATION_INCOMPLETE = "RECONCILIATION_INCOMPLETE";

function nextFlagId(flags: readonly ReviewFlag[]): string {
  return `FLAG-${String(flags.length + 1).padStart(3, "0")}`;
}

function fidelityScore(flags: readonly ReviewFlag[]): number {
  let penalty = 0;
  for (const flag of flags) {
    penalty += flag.severity === "error" ? ERROR_FLAG_PENALTY : WARNING_FLAG_PENALTY;
  }
  return Math.max(0, MAX_FIDELITY_SCORE - penalty);
}

function mismatchFlag(rec: BankReconciliation, flags: readonly ReviewFlag[]): ReviewFlag {
  const stated = rec.period?.statedClosingCents;
  const computed = rec.period?.computedClosingCents;
  return {
    id: nextFlagId(flags),
    code: RECONCILIATION_MISMATCH,
    severity: "error",
    tableId: rec.tableId ?? "bank-statement",
    message: `Posted ending balance does not tie out (discrepancy ${String(rec.discrepancyCents)} cents).`,
    ...(computed !== undefined ? { expected: computed } : {}),
    ...(stated !== undefined ? { actual: stated } : {}),
    discrepancy: rec.discrepancyCents,
    ...(rec.offendingRowIndex !== undefined ? { rowIndex: rec.offendingRowIndex } : {}),
  };
}

function incompleteFlag(rec: BankReconciliation, flags: readonly ReviewFlag[]): ReviewFlag {
  return {
    id: nextFlagId(flags),
    code: RECONCILIATION_INCOMPLETE,
    severity: "error",
    tableId: rec.tableId ?? "bank-statement",
    message: "Bank-statement reconciliation is incomplete; posted opening or closing balances could not be tied out.",
  };
}

function warningFlag(code: string, message: string, tableId: string, flags: readonly ReviewFlag[]): ReviewFlag {
  return {
    id: nextFlagId(flags),
    code,
    severity: "warning",
    tableId,
    message,
  };
}

function appendWarningFlags(verification: MathVerificationResult, rec: BankReconciliation): ReviewFlag[] {
  const flags = [...verification.flags];
  const tableId = rec.tableId ?? "bank-statement";
  for (const warning of rec.warnings ?? []) {
    const code = warning.startsWith("Duplicate") ? "DUPLICATE_TRANSACTION" : "PENDING_EXCLUDED";
    flags.push(warningFlag(code, warning, tableId, flags));
  }
  return flags;
}

/** True when a bank-statement reconciliation failed posted ending-balance tie-out. */
export function reconciliationFailed(rec: BankReconciliation): boolean {
  return rec.status === "discrepancy" || rec.status === "incomplete";
}

/**
 * Adds reconciliation mismatch and diagnostic flags onto a verification result.
 */
export function applyReconciliationGate(
  verification: MathVerificationResult,
  rec: BankReconciliation,
): MathVerificationResult {
  const flags = appendWarningFlags(verification, rec);
  if (rec.status === "discrepancy") flags.push(mismatchFlag(rec, flags));
  if (rec.status === "incomplete") flags.push(incompleteFlag(rec, flags));
  return {
    ...verification,
    flags,
    fidelityScore: fidelityScore(flags),
    passed: flags.every((f) => f.severity !== "error"),
  };
}

function throwIncomplete(): never {
  throw new Error(`${RECONCILIATION_INCOMPLETE}: bank-statement reconciliation is incomplete.`);
}

function throwMismatch(rec: BankReconciliation): never {
  throw new Error(
    `${RECONCILIATION_MISMATCH}: posted ending balance does not tie out (discrepancy ${String(rec.discrepancyCents)} cents).`,
  );
}

/** Throws a structured fail-closed error unless the caller opted into an override. */
export function assertReconciliationAllowsEmit(
  rec: BankReconciliation,
  allowMismatch: boolean,
  doc?: ExtractedDocument,
): void {
  if (doc !== undefined) assertDocumentCalendarDates(doc);
  if (rec.status === "incomplete") throwIncomplete();
  if (rec.status !== "discrepancy" || allowMismatch) return;
  throwMismatch(rec);
}
