/**
 * Deterministic multi-page bank-statement text parser.
 *
 * @packageDocumentation
 */
import {
  assertPossibleCalendarDate,
  assertStatementLineDates,
  isImpossibleMonthDay,
  textHasImpossibleDatePrefix,
} from "./calendarDates.js";
import { centsToDollars, parseMoneyToCents } from "./moneyCents.js";
import { findMoneyTokens } from "./moneyTokens.js";
import { cellForRole, rowFromAssigned } from "./bankRowBuild.js";
import {
  createDateResolveState,
  matchDatePrefix,
  resolveBankDate,
  textHasBankDate,
  type DateResolveState,
} from "./bankDates.js";
import { isPendingOrMemoText } from "./bankPending.js";
import {
  detectBankColumnRole,
  isFooterLine,
  isRepeatedHeaderLine,
  matchClosingBalance,
  matchOpeningBalance,
  splitHeaderLine,
  type BankColumnRole,
} from "./bankHeaders.js";
import type { ExtractedDocument, ExtractedRow, ExtractedTable } from "./types.js";

interface ParseState {
  headers: string[];
  roles: BankColumnRole[];
  rows: ExtractedRow[];
  openingCents: number | null;
  closingCents: number | null;
  runningCents: number | null;
  page: number;
  dates: DateResolveState;
}

interface FlowAssignInput {
  readonly assigned: Map<BankColumnRole, string>;
  readonly roles: readonly BankColumnRole[];
  readonly token: string;
  readonly priorCents: number | null;
  readonly balanceCents: number | null;
}

function assignFlowToken(input: FlowAssignInput): void {
  const cents = parseMoneyToCents(input.token);
  if (input.roles.includes("amount") && !input.roles.includes("debit")) {
    input.assigned.set("amount", input.token);
    return;
  }
  if (cents !== null && input.priorCents !== null && input.balanceCents !== null) {
    const role = input.priorCents + cents === input.balanceCents ? "credit" : "debit";
    input.assigned.set(role, input.token);
    return;
  }
  input.assigned.set(input.roles.includes("credit") ? "credit" : "debit", input.token);
}

function assignMultiFlow(
  assigned: Map<BankColumnRole, string>,
  roles: readonly BankColumnRole[],
  flow: readonly string[],
): void {
  if (flow[0] !== undefined && roles.includes("debit")) assigned.set("debit", flow[0]);
  if (flow[1] !== undefined && roles.includes("credit")) assigned.set("credit", flow[1]);
  if (flow[0] !== undefined && roles.includes("amount") && !roles.includes("debit")) {
    assigned.set("amount", flow[0]);
  }
}

function assignMoneyByRole(
  roles: readonly BankColumnRole[],
  tokens: readonly string[],
  priorCents: number | null,
): Map<BankColumnRole, string> {
  const assigned = new Map<BankColumnRole, string>();
  if (tokens.length === 0) return assigned;
  const hasBalance = roles.includes("balance");
  const balanceToken = hasBalance ? tokens[tokens.length - 1] : undefined;
  if (balanceToken !== undefined) assigned.set("balance", balanceToken);
  const flow = hasBalance ? tokens.slice(0, -1) : [...tokens];
  const balanceCents = balanceToken !== undefined ? parseMoneyToCents(balanceToken) : null;
  if (flow.length === 1 && flow[0] !== undefined) {
    assignFlowToken({ assigned, roles, token: flow[0], priorCents, balanceCents });
    return assigned;
  }
  assignMultiFlow(assigned, roles, flow);
  return assigned;
}

function isTokenBoundary(ch: string | undefined): boolean {
  return ch === undefined || ch === " " || ch === "\t";
}

function stripToken(rest: string, token: string): string {
  let from = rest.length;
  while (from >= 0) {
    const idx = rest.lastIndexOf(token, from);
    if (idx === -1) return rest;
    if (isTokenBoundary(rest[idx - 1]) && isTokenBoundary(rest[idx + token.length])) {
      return `${rest.slice(0, idx)}${rest.slice(idx + token.length)}`;
    }
    from = idx - 1;
  }
  return rest;
}

function descriptionFromLine(line: string, dateRaw: string, tokens: readonly string[]): string {
  let rest = line.slice(dateRaw.length).trim();
  for (const token of tokens) rest = stripToken(rest, token);
  return rest.replace(/\s+/g, " ").trim();
}

function buildBankRow(line: string, state: ParseState): ExtractedRow | null {
  assertStatementLineDates(line);
  const matched = matchDatePrefix(line);
  if (matched === null) return null;
  if (isImpossibleMonthDay(matched.month, matched.day)) assertPossibleCalendarDate(matched.raw);
  const iso = resolveBankDate(matched, state.dates);
  if (iso === null && matched.year !== null) assertPossibleCalendarDate(matched.raw);
  const dateRaw = iso ?? matched.raw;
  const tokens = findMoneyTokens(line);
  if (tokens.length === 0) return null;
  const assigned = assignMoneyByRole(state.roles, tokens, state.runningCents);
  const description = descriptionFromLine(line.trim(), matched.raw, tokens);
  const cells = state.roles.map((role) => cellForRole(role, dateRaw, description, assigned));
  return rowFromAssigned({
    rowIndex: state.rows.length,
    dateRaw,
    description,
    assigned,
    cells,
    page: state.page,
    pending: isPendingOrMemoText(line),
  });
}

function applyMetaLine(line: string, state: ParseState): boolean {
  const opening = matchOpeningBalance(line);
  if (opening !== null) {
    state.openingCents = parseMoneyToCents(opening);
    state.runningCents = state.openingCents;
    return true;
  }
  const closing = matchClosingBalance(line);
  if (closing !== null) {
    state.closingCents = parseMoneyToCents(closing);
    return true;
  }
  const pageMatch = /^page\s+(\d+)/i.exec(line.trim());
  if (pageMatch !== null) {
    state.page = Number(pageMatch[1]);
    return true;
  }
  return false;
}

function applyHeaderLine(trimmed: string, state: ParseState): void {
  if (state.headers.length === 0) {
    state.headers = splitHeaderLine(trimmed);
    state.roles = state.headers.map((h) => detectBankColumnRole(h));
    return;
  }
  if (state.rows.length > 0) state.page += 1;
}

function appendParsedRow(state: ParseState, row: ExtractedRow): void {
  state.rows.push(row);
  if (row.pending === true) return;
  if (row.balance !== undefined) {
    state.runningCents = parseMoneyToCents(row.balance.toFixed(2));
  }
}

function consumeLine(line: string, state: ParseState): void {
  const trimmed = line.trim();
  if (trimmed === "" || isFooterLine(trimmed) || applyMetaLine(trimmed, state)) {
    return;
  }
  if (isRepeatedHeaderLine(trimmed)) {
    applyHeaderLine(trimmed, state);
    return;
  }
  const row = buildBankRow(trimmed, state);
  if (row !== null) appendParsedRow(state, row);
}

function defaultRoles(): { headers: string[]; roles: BankColumnRole[] } {
  const headers = ["Date", "Description", "Debit", "Credit", "Balance"];
  return { headers, roles: headers.map((h) => detectBankColumnRole(h)) };
}

/** True when text looks like a multi-line bank statement register. */
export function looksLikeBankStatementText(text: string): boolean {
  const lower = text.toLowerCase();
  const hasBalance = lower.includes("balance");
  const hasFlow = lower.includes("debit") || lower.includes("credit") || lower.includes("withdrawal") || lower.includes("deposit") || lower.includes("amount");
  return hasBalance && hasFlow && (textHasBankDate(text) || textHasImpossibleDatePrefix(text));
}

/**
 * Parses bank-statement text spanning repeated page headers into one table.
 */
export function parseBankStatementText(text: string, sourceName: string): ExtractedDocument | null {
  if (!looksLikeBankStatementText(text)) {
    return null;
  }
  const fallback = defaultRoles();
  const state: ParseState = {
    headers: [],
    roles: fallback.roles,
    rows: [],
    openingCents: null,
    closingCents: null,
    runningCents: null,
    page: 1,
    dates: createDateResolveState(text),
  };
  for (const line of text.split(/\r?\n/)) {
    consumeLine(line, state);
  }
  if (state.rows.length === 0) {
    return null;
  }
  const headers = state.headers.length > 0 ? state.headers : fallback.headers;
  const table: ExtractedTable = {
    id: "bank-statement",
    title: "Bank Statement",
    documentType: "bank_statement",
    headers,
    rows: state.rows,
    ...(state.openingCents !== null ? { openingBalance: centsToDollars(state.openingCents) } : {}),
    ...(state.closingCents !== null ? { closingBalance: centsToDollars(state.closingCents) } : {}),
  };
  return {
    sourceName,
    extractor: "bank-statement-parser",
    pageCount: state.page,
    tables: [table],
    rawText: text,
  };
}
