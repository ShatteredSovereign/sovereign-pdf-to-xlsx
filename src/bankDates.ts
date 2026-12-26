/**
 * Year-less bank-statement date matching and Dec->Jan year inference.
 *
 * @packageDocumentation
 */
import { formatIsoDate, normalizeIsoDate } from "./normalizers.js";
import {
  collectDates,
  matchDatePrefix,
  textHasBankDate,
  type MatchedBankDate,
} from "./bankDateMatch.js";

const PERIOD_HINTS: readonly string[] = ["period", "from", "through", "thru", "statement dates"];
const ROLLOVER_FROM_MONTH = 11;
const ROLLOVER_TO_MONTH = 2;

export { matchDatePrefix, textHasBankDate };

/** Inclusive statement-period bounds used for year-less date inference. */
export interface StatementPeriod {
  readonly startYear: number;
  readonly startMonth: number;
  readonly endYear: number;
  readonly endMonth: number;
}

/** Year-inference cursor carried across statement rows. */
export interface DateResolveState {
  readonly period: StatementPeriod | null;
  fallbackYear: number | null;
  prevMonth: number | null;
  prevYear: number | null;
}

function lineLooksLikePeriod(line: string): boolean {
  const lower = line.toLowerCase();
  return PERIOD_HINTS.some((hint) => lower.includes(hint));
}

function periodFromDates(dates: readonly MatchedBankDate[]): StatementPeriod | null {
  const start = dates[0];
  const end = dates[1];
  if (start === undefined || end === undefined || start.year === null || end.year === null) {
    return null;
  }
  return { startYear: start.year, startMonth: start.month, endYear: end.year, endMonth: end.month };
}

/** Extracts statement-period start/end months and years from header text. */
export function extractStatementPeriod(text: string): StatementPeriod | null {
  for (const line of text.split(/\r?\n/)) {
    if (!lineLooksLikePeriod(line)) continue;
    const period = periodFromDates(collectDates(line).filter((d) => d.year !== null));
    if (period !== null) return period;
  }
  return null;
}

/** Returns the first fully qualified year found in statement text. */
export function firstYearInText(text: string): number | null {
  for (const matched of collectDates(text)) {
    if (matched.year !== null) return matched.year;
  }
  return null;
}

function yearFromPeriod(month: number, period: StatementPeriod): number {
  if (period.startYear === period.endYear) return period.startYear;
  return month >= period.startMonth ? period.startYear : period.endYear;
}

function yearFromSequence(month: number, state: DateResolveState): number | null {
  const rolled = state.prevMonth !== null && month < state.prevMonth
    && state.prevMonth >= ROLLOVER_FROM_MONTH && month <= ROLLOVER_TO_MONTH;
  if (rolled && state.prevYear !== null) return state.prevYear + 1;
  return state.prevYear ?? state.fallbackYear;
}

function resolveYear(matched: MatchedBankDate, state: DateResolveState): number | null {
  if (matched.year !== null) return matched.year;
  if (state.period !== null) return yearFromPeriod(matched.month, state.period);
  return yearFromSequence(matched.month, state);
}

/** Resolves a matched date to ISO YYYY-MM-DD and updates the year cursor. */
export function resolveBankDate(matched: MatchedBankDate, state: DateResolveState): string | null {
  const year = resolveYear(matched, state);
  if (year === null) return normalizeIsoDate(matched.raw);
  const iso = formatIsoDate(year, matched.month, matched.day);
  if (iso === null) return null;
  state.prevMonth = matched.month;
  state.prevYear = year;
  if (state.fallbackYear === null) state.fallbackYear = year;
  return iso;
}

/** Builds the initial year-inference cursor for a statement. */
export function createDateResolveState(text: string): DateResolveState {
  const period = extractStatementPeriod(text);
  return {
    period,
    fallbackYear: period?.startYear ?? firstYearInText(text),
    prevMonth: null,
    prevYear: null,
  };
}
