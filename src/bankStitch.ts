/**
 * Stitches multi-page bank-statement tables across repeated headers/footers.
 *
 * @packageDocumentation
 */
import { isBankStatementTable, isFooterRow, isRepeatedHeaderRow } from "./bankHeaders.js";
import type { ExtractedDocument, ExtractedRow, ExtractedTable } from "./types.js";

function headersMatch(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  return left.every((h, i) => h.trim().toLowerCase() === (right[i] ?? "").trim().toLowerCase());
}

function cleanRows(table: ExtractedTable): ExtractedRow[] {
  return table.rows.filter((row) => !isRepeatedHeaderRow(table, row) && !isFooterRow(row));
}

function reindexRows(rows: readonly ExtractedRow[]): ExtractedRow[] {
  return rows.map((row, idx) => ({ ...row, rowIndex: idx }));
}

function firstOpening(tables: readonly ExtractedTable[]): number | undefined {
  for (const table of tables) {
    if (table.openingBalance !== undefined) return table.openingBalance;
  }
  return undefined;
}

function lastClosing(tables: readonly ExtractedTable[]): number | undefined {
  for (let i = tables.length - 1; i >= 0; i -= 1) {
    const closing = tables[i]?.closingBalance;
    if (closing !== undefined) return closing;
  }
  return undefined;
}

function stitchTables(tables: readonly ExtractedTable[]): ExtractedTable {
  const head = tables[0];
  if (head === undefined) {
    throw new Error("Cannot stitch an empty bank-statement table list.");
  }
  const rows = reindexRows(tables.flatMap((table) => cleanRows(table)));
  const opening = firstOpening(tables);
  const closing = lastClosing(tables);
  return {
    ...head,
    id: "bank-statement",
    title: head.title || "Bank Statement",
    documentType: "bank_statement",
    rows,
    ...(opening !== undefined ? { openingBalance: opening } : {}),
    ...(closing !== undefined ? { closingBalance: closing } : {}),
  };
}

function compatibleBankTables(tables: readonly ExtractedTable[]): ExtractedTable[] {
  const bank = tables.filter((t) => isBankStatementTable(t));
  if (bank.length === 0) return [];
  const first = bank[0];
  if (first === undefined) return [];
  return bank.filter((t) => headersMatch(first.headers, t.headers));
}

/**
 * Drops repeated headers/footers and concatenates compatible bank tables.
 */
export function stitchBankStatementDocument(doc: ExtractedDocument): ExtractedDocument {
  const bank = compatibleBankTables(doc.tables);
  if (bank.length === 0) {
    return doc;
  }
  const stitched = stitchTables(bank);
  const others = doc.tables.filter((t) => !bank.includes(t));
  return { ...doc, tables: [stitched, ...others] };
}
