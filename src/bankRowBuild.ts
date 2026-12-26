/**
 * Builds typed bank-statement rows from parsed line tokens.
 *
 * @packageDocumentation
 */
import { centsToDollars, parseMoneyToCents } from "./moneyCents.js";
import { normalizeIsoDate } from "./normalizers.js";
import type { BankColumnRole } from "./bankHeaders.js";
import type { ExtractedRow, TableCell } from "./types.js";

function textCell(raw: string): TableCell {
  return { raw, value: raw, type: "text" };
}

function emptyCell(): TableCell {
  return { raw: "", value: null, type: "empty" };
}

function moneyCell(raw: string, absolute: boolean): TableCell {
  const cents = parseMoneyToCents(raw);
  if (cents === null) return textCell(raw);
  const signed = absolute ? Math.abs(cents) : cents;
  return { raw, value: centsToDollars(signed), type: "number" };
}

function dateCell(raw: string): TableCell {
  const iso = normalizeIsoDate(raw);
  return iso !== null ? { raw, value: iso, type: "date" } : textCell(raw);
}

/** Builds one typed cell for a detected bank-statement column role. */
export function cellForRole(
  role: BankColumnRole,
  dateRaw: string,
  description: string,
  assigned: Map<BankColumnRole, string>,
): TableCell {
  if (role === "date") return dateCell(dateRaw);
  if (role === "description") return textCell(description);
  const token = assigned.get(role);
  if (token === undefined || token === "") return emptyCell();
  return moneyCell(token, role === "debit" || role === "credit");
}

function centsField(assigned: Map<BankColumnRole, string>, role: BankColumnRole, absolute: boolean): number | undefined {
  const token = assigned.get(role);
  if (token === undefined) return undefined;
  const cents = parseMoneyToCents(token);
  if (cents === null) return undefined;
  return centsToDollars(absolute ? Math.abs(cents) : cents);
}

/** Input for assembling a typed extracted bank-statement row. */
export interface AssignedRowInput {
  readonly rowIndex: number;
  readonly dateRaw: string;
  readonly description: string;
  readonly assigned: Map<BankColumnRole, string>;
  readonly cells: TableCell[];
  readonly page: number;
  readonly pending: boolean;
}

/** Assembles a typed ExtractedRow from assigned bank-statement fields. */
export function rowFromAssigned(input: AssignedRowInput): ExtractedRow {
  const iso = normalizeIsoDate(input.dateRaw);
  const debit = centsField(input.assigned, "debit", true);
  const credit = centsField(input.assigned, "credit", true);
  const amount = centsField(input.assigned, "amount", false);
  const balance = centsField(input.assigned, "balance", false);
  return {
    rowIndex: input.rowIndex,
    cells: input.cells,
    citation: { page: input.page },
    ...(iso !== null ? { date: iso } : {}),
    ...(input.description !== "" ? { description: input.description } : {}),
    ...(debit !== undefined ? { debit } : {}),
    ...(credit !== undefined ? { credit } : {}),
    ...(amount !== undefined ? { amount } : {}),
    ...(balance !== undefined ? { balance } : {}),
    ...(input.pending ? { pending: true } : {}),
  };
}
