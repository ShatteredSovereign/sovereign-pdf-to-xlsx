/**
 * Financial currency/date normalizers and sibling repo diagnostic cross-hints.
 *
 * @packageDocumentation
 */
import * as path from "node:path";
import { GENERIC_INTAKE_HINT, SIBLING_HINTS } from "./constants.js";
import { centsToDollars, parseMoneyToCents } from "./moneyCents.js";

const MIN_VALID_YEAR = 1900;
const MAX_VALID_YEAR = 2100;
const MIN_VALID_MONTH = 1;
const MAX_VALID_MONTH = 12;
const MIN_VALID_DAY = 1;
const TWO_DIGIT_YEAR_LIMIT = 100;
const MILLENNIUM_BASE_YEAR = 2000;
const PAD_WIDTH_TWO = 2;
const DAYS_IN_MONTH: readonly number[] = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const LEAP_DAY = 29;
const GREGORIAN_CENTURY = 400;

const MONTH_MAP: ReadonlyMap<string, string> = new Map([
  ["jan", "01"], ["feb", "02"], ["mar", "03"], ["apr", "04"],
  ["may", "05"], ["jun", "06"], ["jul", "07"], ["aug", "08"],
  ["sep", "09"], ["oct", "10"], ["nov", "11"], ["dec", "12"],
]);

/**
 * Returns a neutral diagnostic cross-hint pointing to a sibling Sovereign repo
 * when an unsupported file extension is supplied.
 */
export function getUnsupportedInputHint(filePathOrExt: string): string {
  const ext = filePathOrExt.startsWith(".")
    ? filePathOrExt.toLowerCase()
    : path.extname(filePathOrExt).toLowerCase();
  return SIBLING_HINTS.get(ext) ?? GENERIC_INTAKE_HINT;
}

function isEmptyMoneyToken(trimmed: string): boolean {
  return trimmed === "" || trimmed === "-" || trimmed === "--";
}

/**
 * Parses accounting currency strings (e.g., "$1,234.56", "(450.00)", "125.50-")
 * into exact integer-cent dollar amounts, or null when not numeric.
 */
export function normalizeMoney(raw: string): number | null {
  const trimmed = raw.trim();
  if (isEmptyMoneyToken(trimmed)) {
    return null;
  }
  const cents = parseMoneyToCents(trimmed);
  return cents === null ? null : centsToDollars(cents);
}

function pad2(n: number): string {
  return String(n).padStart(PAD_WIDTH_TWO, "0");
}

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % GREGORIAN_CENTURY === 0);
}

function daysInMonth(year: number, month: number): number {
  if (month === 2 && isLeapYear(year)) return LEAP_DAY;
  return DAYS_IN_MONTH[month] ?? 0;
}

/** True when year/month/day form a real Gregorian calendar date. */
export function isValidYmd(y: number, m: number, d: number): boolean {
  return (
    y >= MIN_VALID_YEAR &&
    y <= MAX_VALID_YEAR &&
    m >= MIN_VALID_MONTH &&
    m <= MAX_VALID_MONTH &&
    d >= MIN_VALID_DAY &&
    d <= daysInMonth(y, m)
  );
}

function parseSlashDate(trimmed: string): string | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(trimmed);
  if (m === null) {
    return null;
  }
  const month = Number(m[1]);
  const day = Number(m[2]);
  const rawYear = Number(m[3]);
  const year = rawYear < TWO_DIGIT_YEAR_LIMIT ? MILLENNIUM_BASE_YEAR + rawYear : rawYear;
  return isValidYmd(year, month, day) ? `${year}-${pad2(month)}-${pad2(day)}` : null;
}

function parseNamedMonthDate(trimmed: string): string | null {
  const m = /^([A-Za-z]{3})[a-z]*\s+(\d{1,2}),?\s+(\d{4})$/.exec(trimmed);
  if (m === null) {
    return null;
  }
  const mm = MONTH_MAP.get((m[1] ?? "").toLowerCase());
  const day = Number(m[2]);
  const year = Number(m[3]);
  if (mm === undefined || !isValidYmd(year, Number(mm), day)) {
    return null;
  }
  return `${year}-${mm}-${pad2(day)}`;
}

/**
 * Normalizes common financial date strings (YYYY-MM-DD, MM/DD/YYYY, MMM DD, YYYY)
 * into ISO-8601 YYYY-MM-DD format, or returns null if unrecognized.
 */
export function normalizeIsoDate(raw: string): string | null {
  const trimmed = raw.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (iso !== null) {
    const y = Number(iso[1]);
    const m = Number(iso[2]);
    const d = Number(iso[3]);
    return isValidYmd(y, m, d) ? trimmed : null;
  }
  return parseSlashDate(trimmed) ?? parseNamedMonthDate(trimmed);
}

/** Formats a validated Y-M-D triple as YYYY-MM-DD. */
export function formatIsoDate(year: number, month: number, day: number): string | null {
  return isValidYmd(year, month, day) ? `${year}-${pad2(month)}-${pad2(day)}` : null;
}
