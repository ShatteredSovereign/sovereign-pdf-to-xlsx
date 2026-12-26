/**
 * Finite-number and numeric-column guards for financial table verification.
 *
 * @packageDocumentation
 */
import type { ExtractedRow, ExtractedTable } from "./types.js";

const NUMERIC_HEADER_HINTS: readonly string[] = [
  "qty", "quantity", "rate", "price", "amount", "total", "balance", "debit", "credit", "withdrawal", "deposit",
];

function isNumericHeader(header: string): boolean {
  const h = header.trim().toLowerCase();
  return NUMERIC_HEADER_HINTS.some((hint) => h.includes(hint));
}

/**
 * True when a numeric-column token is present but not a finite money amount.
 */
export function isNonNumericMoneyToken(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed === "-" || trimmed === "--") {
    return false;
  }
  const core = trimmed.startsWith("(") && trimmed.endsWith(")") ? trimmed.slice(1, -1) : trimmed;
  const stripped = core.replace(/[$€£¥,\s]/g, "");
  return !/^[+-]?\d+(?:\.\d+)?$/.test(stripped);
}

/**
 * True when a row carries NaN or Infinity in a numeric field or cell.
 */
export function rowHasNonFiniteNumber(row: ExtractedRow): boolean {
  const fields = [row.quantity, row.rate, row.amount, row.debit, row.credit, row.balance];
  if (fields.some((n) => n !== undefined && !Number.isFinite(n))) {
    return true;
  }
  return row.cells.some((c) => typeof c.value === "number" && !Number.isFinite(c.value));
}

/** A non-numeric money cell discovered on a verified row. */
export interface NonNumericMoneyHit {
  readonly column: string;
  readonly raw: string;
}

/**
 * Collects non-numeric text values sitting in numeric financial columns.
 */
export function findNonNumericMoneyCells(table: ExtractedTable, row: ExtractedRow): readonly NonNumericMoneyHit[] {
  const hits: NonNumericMoneyHit[] = [];
  for (let col = 0; col < table.headers.length; col += 1) {
    const header = table.headers[col] ?? "";
    const cell = row.cells[col];
    if (!isNumericHeader(header) || cell?.type !== "text") {
      continue;
    }
    if (isNonNumericMoneyToken(cell.raw)) {
      hits.push({ column: header, raw: cell.raw });
    }
  }
  return hits;
}
