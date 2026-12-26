/**
 * Deterministic duplicate posted-transaction detection.
 *
 * @packageDocumentation
 */
import { numberToCents, subCents } from "./moneyCents.js";
import { isPendingOrMemoRow } from "./bankPending.js";
import type { DuplicateTransaction } from "./bankTypes.js";
import type { ExtractedRow } from "./types.js";

function centsOrZero(value: number | undefined): number {
  if (value === undefined) return 0;
  return numberToCents(value) ?? 0;
}

function rowAmountCents(row: ExtractedRow): number | null {
  if (row.amount !== undefined) return numberToCents(row.amount);
  if (row.debit !== undefined || row.credit !== undefined) {
    return subCents(centsOrZero(row.credit), centsOrZero(row.debit));
  }
  return null;
}

function collapseSpace(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, " ");
}

function rowLabel(row: ExtractedRow): string {
  const description = collapseSpace(row.description ?? "");
  if (description !== "") return description;
  return collapseSpace(row.cells.map((cell) => cell.raw).join(" "));
}

function duplicateKey(row: ExtractedRow): string | null {
  const amount = rowAmountCents(row);
  if (row.date === undefined || amount === null) return null;
  return `${row.date}\u001f${String(amount)}\u001f${rowLabel(row)}`;
}

function pushIndex(groups: Map<string, number[]>, key: string, rowIndex: number): void {
  const existing = groups.get(key);
  if (existing === undefined) {
    groups.set(key, [rowIndex]);
    return;
  }
  existing.push(rowIndex);
}

function toDuplicate(key: string, rowIndexes: readonly number[]): DuplicateTransaction {
  const [date = "", amount = "0", description = ""] = key.split("\u001f");
  return { date, amountCents: Number(amount), description, rowIndexes };
}

/** Finds posted rows that share date, signed amount, and normalized description. */
export function findDuplicateTransactions(rows: readonly ExtractedRow[]): DuplicateTransaction[] {
  const groups = new Map<string, number[]>();
  for (const row of rows) {
    if (isPendingOrMemoRow(row)) continue;
    const key = duplicateKey(row);
    if (key === null) continue;
    pushIndex(groups, key, row.rowIndex);
  }
  const duplicates: DuplicateTransaction[] = [];
  for (const [key, rowIndexes] of groups) {
    if (rowIndexes.length > 1) duplicates.push(toDuplicate(key, rowIndexes));
  }
  return duplicates;
}

/** Builds human-readable duplicate warnings for reconciliation diagnostics. */
export function duplicateWarnings(duplicates: readonly DuplicateTransaction[]): string[] {
  return duplicates.map((dup) => {
    const rows = dup.rowIndexes.join(",");
    return `Duplicate posted transaction on ${dup.date} amount ${String(dup.amountCents)} cents (${dup.description || "no description"}) at rows ${rows}.`;
  });
}
