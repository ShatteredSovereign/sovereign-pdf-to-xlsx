/**
 * Linear scanners for ISO, slash, and named bank-statement dates.
 *
 * @packageDocumentation
 */
import { isValidYmd } from "./normalizers.js";

const TWO_DIGIT_YEAR_BASE = 2000;
const MAX_MONTH = 12;
const MAX_DAY = 31;
const ISO_YEAR_DIGITS = 4;
const TWO_DIGIT_YEAR = 2;

const MONTH_NAMES: ReadonlyMap<string, number> = new Map([
  ["january", 1], ["february", 2], ["march", 3], ["april", 4],
  ["may", 5], ["june", 6], ["july", 7], ["august", 8],
  ["september", 9], ["october", 10], ["november", 11], ["december", 12],
  ["jan", 1], ["feb", 2], ["mar", 3], ["apr", 4],
  ["jun", 6], ["jul", 7], ["aug", 8], ["sep", 9], ["oct", 10], ["nov", 11], ["dec", 12],
]);

/** A date token found on a bank-statement line. */
export interface MatchedBankDate {
  readonly raw: string;
  readonly month: number;
  readonly day: number;
  readonly year: number | null;
}

interface SlashParts {
  readonly text: string;
  readonly start: number;
  readonly month: number;
  readonly day: number;
  readonly end: number;
}

function isDigitChar(ch: string | undefined): boolean {
  return ch !== undefined && ch >= "0" && ch <= "9";
}

function isLetterChar(ch: string | undefined): boolean {
  if (ch === undefined) return false;
  const lower = ch.toLowerCase();
  return lower >= "a" && lower <= "z";
}

function readDigits(text: string, start: number, max: number): { value: number; end: number; digits: number } | null {
  let i = start;
  while (i < text.length && i - start < max && isDigitChar(text[i])) i += 1;
  const digits = i - start;
  if (digits === 0) return null;
  return { value: Number(text.slice(start, i)), end: i, digits };
}

function twoDigitYear(raw: number): number {
  return raw < 100 ? TWO_DIGIT_YEAR_BASE + raw : raw;
}

function twoDigitsAfterDash(text: string, dashAt: number): { value: number; end: number } | null {
  if (text[dashAt] !== "-") return null;
  const part = readDigits(text, dashAt + 1, 2);
  return part?.digits === 2 ? part : null;
}

function isoParts(text: string, start: number): { year: number; month: number; day: number; end: number } | null {
  const year = readDigits(text, start, ISO_YEAR_DIGITS);
  if (year?.digits !== ISO_YEAR_DIGITS) return null;
  const month = twoDigitsAfterDash(text, year.end);
  if (month === null) return null;
  const day = twoDigitsAfterDash(text, month.end);
  if (day === null) return null;
  return { year: year.value, month: month.value, day: day.value, end: day.end };
}

function matchIsoAt(text: string, start: number): MatchedBankDate | null {
  const parts = isoParts(text, start);
  if (parts === null || !isValidYmd(parts.year, parts.month, parts.day)) return null;
  return { raw: text.slice(start, parts.end), month: parts.month, day: parts.day, year: parts.year };
}

function yearlessSlash(parts: SlashParts): MatchedBankDate | null {
  if (parts.month < 1 || parts.month > MAX_MONTH || parts.day < 1 || parts.day > MAX_DAY) return null;
  return { raw: parts.text.slice(parts.start, parts.end), month: parts.month, day: parts.day, year: null };
}

function datedSlash(parts: SlashParts): MatchedBankDate | null {
  const year = readDigits(parts.text, parts.end + 1, ISO_YEAR_DIGITS);
  if (year === null || (year.digits !== TWO_DIGIT_YEAR && year.digits !== ISO_YEAR_DIGITS)) return null;
  const fullYear = twoDigitYear(year.value);
  if (!isValidYmd(fullYear, parts.month, parts.day)) return null;
  return { raw: parts.text.slice(parts.start, year.end), month: parts.month, day: parts.day, year: fullYear };
}

function matchSlashAt(text: string, start: number): MatchedBankDate | null {
  const month = readDigits(text, start, 2);
  if (month === null || text[month.end] !== "/") return null;
  const day = readDigits(text, month.end + 1, 2);
  if (day === null) return null;
  const parts: SlashParts = { text, start, month: month.value, day: day.value, end: day.end };
  return text[day.end] !== "/" ? yearlessSlash(parts) : datedSlash(parts);
}

function skipNamedSep(text: string, start: number): number {
  let i = start;
  if (text[i] === ",") i += 1;
  while (text[i] === " ") i += 1;
  return i;
}

function namedYear(parts: SlashParts): MatchedBankDate | null {
  const year = readDigits(parts.text, skipNamedSep(parts.text, parts.end), ISO_YEAR_DIGITS);
  if (year?.digits !== ISO_YEAR_DIGITS || !isValidYmd(year.value, parts.month, parts.day)) return null;
  return { raw: parts.text.slice(parts.start, year.end), month: parts.month, day: parts.day, year: year.value };
}

function matchNamedAt(text: string, start: number): MatchedBankDate | null {
  let i = start;
  while (i < text.length && isLetterChar(text[i])) i += 1;
  const month = MONTH_NAMES.get(text.slice(start, i).toLowerCase());
  if (month === undefined) return null;
  while (text[i] === " ") i += 1;
  const day = readDigits(text, i, 2);
  if (day === null) return null;
  return namedYear({ text, start, month, day: day.value, end: day.end });
}

function matchDateAt(text: string, start: number): MatchedBankDate | null {
  return matchIsoAt(text, start) ?? matchSlashAt(text, start) ?? matchNamedAt(text, start);
}

function isBoundary(ch: string | undefined): boolean {
  return ch === undefined || !isDigitChar(ch);
}

/** Matches a date token at the start of a trimmed statement line. */
export function matchDatePrefix(line: string): MatchedBankDate | null {
  const trimmed = line.trim();
  const matched = matchDateAt(trimmed, 0);
  if (matched === null) return null;
  return isBoundary(trimmed[matched.raw.length]) ? matched : null;
}

/** True when text contains at least one recognizable statement date. */
export function textHasBankDate(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    if (!isBoundary(text[i - 1])) continue;
    if (matchDateAt(text, i) !== null) return true;
  }
  return false;
}

/** Collects every date token in left-to-right order. */
export function collectDates(text: string): MatchedBankDate[] {
  const found: MatchedBankDate[] = [];
  let i = 0;
  while (i < text.length) {
    if (!isBoundary(text[i - 1])) {
      i += 1;
      continue;
    }
    const matched = matchDateAt(text, i);
    if (matched === null) {
      i += 1;
      continue;
    }
    found.push(matched);
    i += matched.raw.length;
  }
  return found;
}
