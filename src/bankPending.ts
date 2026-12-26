/**
 * Pending and memo row detection for posted bank-statement tie-out.
 *
 * @packageDocumentation
 */
import type { ExtractedRow } from "./types.js";

function isLetterChar(ch: string | undefined): boolean {
  if (ch === undefined) return false;
  const lower = ch.toLowerCase();
  return lower >= "a" && lower <= "z";
}

function hasBoundedWord(text: string, word: string): boolean {
  const lower = text.toLowerCase();
  let from = 0;
  while (from <= lower.length - word.length) {
    const at = lower.indexOf(word, from);
    if (at === -1) return false;
    const before = at === 0 ? undefined : lower[at - 1];
    const after = lower[at + word.length];
    if (!isLetterChar(before) && !isLetterChar(after)) return true;
    from = at + 1;
  }
  return false;
}

function rowText(row: ExtractedRow): string {
  const cells = row.cells.map((c) => c.raw).join(" ");
  return `${row.description ?? ""} ${cells}`.trim();
}

/** True when a line or row is a PENDING or memo item, not a posted transaction. */
export function isPendingOrMemoText(text: string): boolean {
  return hasBoundedWord(text, "pending") || hasBoundedWord(text, "memo");
}

/** True when an extracted row should be excluded from posted running-balance math. */
export function isPendingOrMemoRow(row: ExtractedRow): boolean {
  return row.pending === true || isPendingOrMemoText(rowText(row));
}

/** Returns posted rows only, preserving original row indexes. */
export function postedRows(rows: readonly ExtractedRow[]): ExtractedRow[] {
  return rows.filter((row) => !isPendingOrMemoRow(row));
}
