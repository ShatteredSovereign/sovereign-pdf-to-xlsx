/**
 * Bank-statement stitching and integer-cent reconciliation contracts.
 *
 * @packageDocumentation
 */

/** One row-level running-balance check in integer cents. */
export interface RunningBalanceCheck {
  /** 0-based row index in the stitched table. */
  readonly rowIndex: number;
  /** 1-based source page when cited. */
  readonly page?: number;
  /** Prior running balance in cents. */
  readonly priorCents: number;
  /** Signed row delta in cents (credit - debit, or amount). */
  readonly deltaCents: number;
  /** Expected balance after applying the delta. */
  readonly expectedCents: number;
  /** Stated balance from the balance column, when present. */
  readonly statedCents?: number;
  /** True when the stated balance matches the expected balance. */
  readonly matched: boolean;
}

/** Period-level opening + credits - debits === closing diagnostic. */
export interface PeriodTieOut {
  /** Opening balance in cents. */
  readonly openingCents: number;
  /** Sum of credit/deposit amounts in cents. */
  readonly creditsCents: number;
  /** Sum of debit/withdrawal amounts in cents. */
  readonly debitsCents: number;
  /** Computed closing: opening + credits - debits. */
  readonly computedClosingCents: number;
  /** Stated closing balance in cents when present. */
  readonly statedClosingCents?: number;
  /** Signed discrepancy (stated - computed) in cents. */
  readonly discrepancyCents: number;
  /** True when stated closing is present and equals computed closing. */
  readonly balanced: boolean;
}

/** One deterministic duplicate posted-transaction group. */
export interface DuplicateTransaction {
  /** Normalized ISO date shared by the duplicate rows. */
  readonly date: string;
  /** Signed posted amount in integer cents. */
  readonly amountCents: number;
  /** Normalized description or reference text. */
  readonly description: string;
  /** 0-based row indexes that share the duplicate key. */
  readonly rowIndexes: readonly number[];
}

/** Structured bank-statement reconciliation diagnostics. */
export interface BankReconciliation {
  /** True when period tie-out and every running-balance row match. */
  readonly balanced: boolean;
  /** Signed period discrepancy in cents (0 when balanced or incomplete). */
  readonly discrepancyCents: number;
  /** Human-readable status label. */
  readonly status: "balanced" | "discrepancy" | "incomplete" | "not_applicable";
  /** 0-based offending row index when a running-balance break is found. */
  readonly offendingRowIndex?: number;
  /** 1-based offending page index when a running-balance break is found. */
  readonly offendingPage?: number;
  /** Period tie-out figures. */
  readonly period: PeriodTieOut | null;
  /** Row-by-row running-balance checks. */
  readonly rowChecks: readonly RunningBalanceCheck[];
  /** Table identifier that was reconciled. */
  readonly tableId?: string;
  /** Duplicate posted transactions sharing date, amount, and description. */
  readonly duplicates?: readonly DuplicateTransaction[];
  /** Non-fatal reconciliation diagnostics (pending exclusions, duplicates). */
  readonly warnings?: readonly string[];
}
