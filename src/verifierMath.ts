/**
 * Shared integer-cent helpers and verification context for the math verifier.
 *
 * @packageDocumentation
 */
import { centsToDollars, numberToCents, subCents } from "./moneyCents.js";
import type { ExtractedRow, ReviewFlag } from "./types.js";

const FLAG_ID_DIGITS = 3;

/** Mutable counters and flags collected during document math verification. */
export interface VerifyContext {
  readonly tolerance: number;
  readonly minConfidence: number;
  readonly flags: ReviewFlag[];
  checkedRows: number;
  checkedBalances: number;
  checkedTotals: number;
  checkedLineItems: number;
  nextFlagId: number;
}

/** Rounds a dollar amount through integer cents. */
export function round2(n: number): number {
  const cents = numberToCents(n);
  return cents === null ? n : centsToDollars(cents);
}

/** Returns the integer-cent dollar delta between actual and expected amounts. */
export function centsDelta(actual: number, expected: number): number {
  const actualCents = numberToCents(actual) ?? 0;
  const expectedCents = numberToCents(expected) ?? 0;
  return centsToDollars(subCents(actualCents, expectedCents));
}

/** True when a discrepancy is non-finite or exceeds the allowed tolerance. */
export function exceedsTolerance(discrepancy: number, tolerance: number): boolean {
  return !Number.isFinite(discrepancy) || Math.abs(discrepancy) > tolerance;
}

/** Rejects non-finite or negative verifier options. */
export function assertValidOption(name: string, value: number): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} must be a finite non-negative number (got ${String(value)}).`);
  }
  return value;
}

/** Signed row delta from amount or credit-minus-debit, in dollars. */
export function rowDelta(row: ExtractedRow): number | null {
  if (row.amount !== undefined) {
    return row.amount;
  }
  if (row.debit !== undefined || row.credit !== undefined) {
    const credit = numberToCents(row.credit ?? 0) ?? 0;
    const debit = numberToCents(row.debit ?? 0) ?? 0;
    return centsToDollars(subCents(credit, debit));
  }
  return null;
}

/** Appends a review flag with the next sequential FLAG-NNN identifier. */
export function pushFlag(ctx: VerifyContext, flag: Omit<ReviewFlag, "id">): void {
  ctx.nextFlagId += 1;
  ctx.flags.push({ id: `FLAG-${String(ctx.nextFlagId).padStart(FLAG_ID_DIGITS, "0")}`, ...flag });
}
