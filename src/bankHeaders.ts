/**
 * Bank-statement header, footer, and column-role detection.
 *
 * @packageDocumentation
 */
import type { ExtractedRow, ExtractedTable } from "./types.js";

const HEADER_HINTS: readonly string[] = ["date", "description", "balance", "debit", "credit", "amount", "withdrawal", "deposit"];
const FOOTER_RE = /^(page\s+\d+(\s+of\s+\d+)?|continued|continued on next page)$/i;
const OPENING_RE = /(?:opening|beginning)\s+balance[:\s]+(.+)$/i;
const CLOSING_RE = /(?:closing|ending)\s+balance[:\s]+(.+)$/i;

/** Column roles used when parsing bank-statement lines. */
export type BankColumnRole = "date" | "description" | "debit" | "credit" | "amount" | "balance" | "other";

const ROLE_KEYWORDS: readonly (readonly [BankColumnRole, readonly string[]])[] = [
  ["date", ["date"]],
  ["description", ["desc", "memo", "payee"]],
  ["balance", ["balance"]],
  ["debit", ["debit", "withdrawal"]],
  ["credit", ["credit", "deposit"]],
  ["amount", ["amount"]],
];

/** Detects a bank-statement column role from a header label. */
export function detectBankColumnRole(header: string): BankColumnRole {
  const h = header.trim().toLowerCase();
  for (const [role, keys] of ROLE_KEYWORDS) {
    if (keys.some((k) => h.includes(k))) return role;
  }
  return "other";
}

function headerScore(text: string): number {
  const lower = text.toLowerCase();
  return HEADER_HINTS.filter((hint) => lower.includes(hint)).length;
}

/** True when a line looks like a repeated transaction-table header. */
export function isRepeatedHeaderLine(line: string): boolean {
  return headerScore(line) >= 3;
}

/** True when a line is a page footer or continuation marker. */
export function isFooterLine(line: string): boolean {
  return FOOTER_RE.test(line.trim());
}

/** True when a table looks like a bank-statement transaction register. */
export function isBankStatementTable(table: ExtractedTable): boolean {
  if (table.documentType === "bank_statement") {
    return true;
  }
  const headerText = table.headers.map((h) => h.trim().toLowerCase()).join(" ");
  if (["qty", "quantity", "rate"].some((k) => headerText.includes(k))) {
    return false;
  }
  const roles = table.headers.map((h) => detectBankColumnRole(h));
  const hasMoney = roles.includes("debit") || roles.includes("credit") || roles.includes("amount");
  return roles.includes("date") && hasMoney && roles.includes("balance");
}

function rowText(row: ExtractedRow): string {
  return row.cells.map((c) => c.raw).join(" ").trim();
}

/** True when a data row is a repeated header copied onto a later page. */
export function isRepeatedHeaderRow(table: ExtractedTable, row: ExtractedRow): boolean {
  const joined = row.cells.map((c) => c.raw.trim().toLowerCase()).join("|");
  const headers = table.headers.map((h) => h.trim().toLowerCase()).join("|");
  if (joined === headers) {
    return true;
  }
  return isRepeatedHeaderLine(rowText(row));
}

/** True when a data row is a page footer rather than a transaction. */
export function isFooterRow(row: ExtractedRow): boolean {
  const text = rowText(row);
  return text === "" || isFooterLine(text);
}

/** Extracts an opening-balance money token from a statement line. */
export function matchOpeningBalance(line: string): string | null {
  const m = OPENING_RE.exec(line.trim());
  return m?.[1]?.trim() ?? null;
}

/** Extracts a closing-balance money token from a statement line. */
export function matchClosingBalance(line: string): string | null {
  const m = CLOSING_RE.exec(line.trim());
  return m?.[1]?.trim() ?? null;
}

/** Splits a header line into column labels. */
export function splitHeaderLine(line: string): string[] {
  if (line.includes(",")) {
    return line.split(",").map((p) => p.trim()).filter((p) => p !== "");
  }
  if (line.includes("\t")) {
    return line.split("\t").map((p) => p.trim()).filter((p) => p !== "");
  }
  return line.trim().split(/\s{2,}|\s+/).map((p) => p.trim()).filter((p) => p !== "");
}
