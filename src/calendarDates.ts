/**
 * Calendar-date shape detection and fail-closed impossible-date rejection.
 *
 * @packageDocumentation
 */
import { isValidYmd, normalizeIsoDate } from "./normalizers.js";
import type { ExtractedDocument, ExtractedRow, TableCell } from "./types.js";

const ISO_DATE_LEN = 10;
const MIN_MONTH = 1;
const MAX_MONTH = 12;
const MIN_DAY = 1;
const MAX_DAY_ANY_MONTH = 31;
const DAYS_IN_MONTH: readonly number[] = [0, 31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const TWO_DIGIT_YEAR_BASE = 2000;

/** Structured fail-closed error code for impossible calendar dates. */
export const INVALID_CALENDAR_DATE = "INVALID_CALENDAR_DATE";

function isDigitChar(ch: string | undefined): boolean {
  return ch !== undefined && ch >= "0" && ch <= "9";
}

function isDigitRun(text: string, start: number, len: number): boolean {
  for (let i = 0; i < len; i += 1) {
    if (!isDigitChar(text[start + i])) return false;
  }
  return true;
}

function isIsoShape(text: string): boolean {
  return text.length === ISO_DATE_LEN
    && isDigitRun(text, 0, 4)
    && text[4] === "-"
    && isDigitRun(text, 5, 2)
    && text[7] === "-"
    && isDigitRun(text, 8, 2);
}

function slashYear(text: string, start: number): number | null {
  if (text[start] !== "/") return null;
  const year = readSlashNumber(text, start + 1, 4);
  if (year === null || year.end !== text.length) return null;
  if (year.digits !== 2 && year.digits !== 4) return null;
  return year.digits === 2 ? TWO_DIGIT_YEAR_BASE + year.value : year.value;
}

function slashParts(text: string): { month: number; day: number; year: number | null } | null {
  const first = readSlashNumber(text, 0, 2);
  if (first === null || text[first.end] !== "/") return null;
  const second = readSlashNumber(text, first.end + 1, 2);
  if (second === null) return null;
  if (second.end === text.length) return { month: first.value, day: second.value, year: null };
  const year = slashYear(text, second.end);
  return year === null ? null : { month: first.value, day: second.value, year };
}

function readSlashNumber(text: string, start: number, max: number): { value: number; end: number; digits: number } | null {
  let i = start;
  while (i < text.length && i - start < max && isDigitChar(text[i])) i += 1;
  const digits = i - start;
  if (digits === 0) return null;
  return { value: Number(text.slice(start, i)), end: i, digits };
}

const MONTH_PREFIXES: ReadonlySet<string> = new Set([
  "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec",
]);

function namedShape(text: string): boolean {
  const month = readNamedMonth(text);
  if (month === null) return false;
  if (!MONTH_PREFIXES.has(text.slice(0, 3).toLowerCase())) return false;
  let i = month.end;
  while (text[i] === " ") i += 1;
  const day = readSlashNumber(text, i, 2);
  if (day === null) return false;
  i = day.end;
  if (text[i] === ",") i += 1;
  while (text[i] === " ") i += 1;
  return isDigitRun(text, i, 4) && i + 4 === text.length;
}

function readNamedMonth(text: string): { end: number } | null {
  let i = 0;
  while (i < text.length && isLetter(text[i])) i += 1;
  if (i < 3) return null;
  return { end: i };
}

function isLetter(ch: string | undefined): boolean {
  if (ch === undefined) return false;
  const lower = ch.toLowerCase();
  return lower >= "a" && lower <= "z";
}

/** True when a token has a calendar-date shape, even if the day is impossible. */
export function looksLikeCalendarDate(raw: string): boolean {
  const trimmed = raw.trim();
  return isIsoShape(trimmed) || slashParts(trimmed) !== null || namedShape(trimmed);
}

/** True when month/day cannot occur in a leap year (used for year-less prefixes). */
export function isImpossibleMonthDay(month: number, day: number): boolean {
  if (month < MIN_MONTH || month > MAX_MONTH || day < MIN_DAY || day > MAX_DAY_ANY_MONTH) return true;
  return day > (DAYS_IN_MONTH[month] ?? 0);
}

/** True when a date-shaped token cannot exist on the Gregorian calendar. */
export function isImpossibleCalendarDate(raw: string): boolean {
  const trimmed = raw.trim();
  if (!looksLikeCalendarDate(trimmed)) return false;
  if (normalizeIsoDate(trimmed) !== null) return false;
  const slash = slashParts(trimmed);
  if (slash !== null && slash.year === null) return isImpossibleMonthDay(slash.month, slash.day);
  if (slash !== null && slash.year !== null) return !isValidYmd(slash.year, slash.month, slash.day);
  return true;
}

/** Throws when a date-shaped token is not a real calendar date. */
export function assertPossibleCalendarDate(raw: string): void {
  if (!isImpossibleCalendarDate(raw)) return;
  throw new Error(`${INVALID_CALENDAR_DATE}: rejected impossible calendar date "${raw.trim()}".`);
}

/** Builds a typed CSV date cell, rejecting impossible calendar dates. */
export function typedDateCell(trimmed: string): TableCell {
  assertPossibleCalendarDate(trimmed);
  const iso = normalizeIsoDate(trimmed);
  return iso !== null
    ? { raw: trimmed, value: iso, type: "date" }
    : { raw: trimmed, value: trimmed, type: "text" };
}

function cellHasImpossibleDate(cell: TableCell): boolean {
  if (isImpossibleCalendarDate(cell.raw)) return true;
  return typeof cell.value === "string" && isImpossibleCalendarDate(cell.value);
}

function rowHasImpossibleDate(row: ExtractedRow): boolean {
  if (row.date !== undefined && isImpossibleCalendarDate(row.date)) return true;
  return row.cells.some((cell) => cellHasImpossibleDate(cell));
}

/** True when any extracted row carries an impossible calendar date. */
export function documentHasImpossibleDate(doc: ExtractedDocument): boolean {
  return doc.tables.some((table) => table.rows.some((row) => rowHasImpossibleDate(row)));
}

/** Throws when a document still carries an impossible calendar date. */
export function assertDocumentCalendarDates(doc: ExtractedDocument): void {
  if (!documentHasImpossibleDate(doc)) return;
  throw new Error(`${INVALID_CALENDAR_DATE}: document contains an impossible calendar date.`);
}

function firstToken(line: string): string {
  const trimmed = line.trim();
  let i = 0;
  while (i < trimmed.length && trimmed[i] !== " " && trimmed[i] !== "\t") i += 1;
  return trimmed.slice(0, i);
}

/** Returns an impossible date token at the start of a statement line, if any. */
export function impossibleDatePrefix(line: string): string | undefined {
  const token = firstToken(line);
  if (token !== "" && isImpossibleCalendarDate(token)) return token;
  const iso = line.trim().slice(0, ISO_DATE_LEN);
  return isIsoShape(iso) && isImpossibleCalendarDate(iso) ? iso : undefined;
}

/** Throws when a statement line starts with an impossible calendar date. */
export function assertStatementLineDates(line: string): void {
  const badPrefix = impossibleDatePrefix(line);
  if (badPrefix !== undefined) assertPossibleCalendarDate(badPrefix);
}

/** True when any statement line starts with an impossible calendar date. */
export function textHasImpossibleDatePrefix(text: string): boolean {
  for (const line of text.split(/\r?\n/)) {
    if (impossibleDatePrefix(line) !== undefined) return true;
  }
  return false;
}

