/**
 * Exact integer-cent money arithmetic for financial tie-out math.
 *
 * All conversions parse decimal digits as integers so IEEE-754 rounding
 * never participates in running-balance or period reconciliation.
 *
 * @packageDocumentation
 */

const CENTS_PER_DOLLAR = 100;
const CENT_DIGITS = 2;
const HALF_UP_DIGIT = 5;

/** True when `value` is an integer cent amount inside the safe integer range. */
export function isSafeCents(value: number): boolean {
  return Number.isInteger(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER;
}

function isEmptyMoneyToken(trimmed: string): boolean {
  return trimmed === "" || trimmed === "-" || trimmed === "--";
}

function isLetterChar(ch: string | undefined): boolean {
  if (ch === undefined) return false;
  const lower = ch.toLowerCase();
  return lower >= "a" && lower <= "z";
}

function stripDrCrSuffix(raw: string): { text: string; debit: boolean; credit: boolean } {
  const trimmed = raw.trim();
  if (trimmed.length < 3) return { text: trimmed, debit: false, credit: false };
  const suffix = trimmed.slice(-2).toUpperCase();
  const before = trimmed[trimmed.length - 3];
  if (suffix !== "DR" && suffix !== "CR") return { text: trimmed, debit: false, credit: false };
  if (isLetterChar(before) && before !== " ") return { text: trimmed, debit: false, credit: false };
  return {
    text: trimmed.slice(0, -2).trim(),
    debit: suffix === "DR",
    credit: suffix === "CR",
  };
}

function stripTrailingMinus(raw: string): { text: string; negative: boolean } {
  const trimmed = raw.trim();
  if (trimmed.length > 1 && trimmed.endsWith("-")) {
    return { text: trimmed.slice(0, -1).trim(), negative: true };
  }
  return { text: trimmed, negative: false };
}

function resolveNegative(
  paren: boolean,
  trailingNeg: boolean,
  leadingNeg: boolean,
  signed: { debit: boolean; credit: boolean },
): boolean {
  if (paren || trailingNeg || leadingNeg || signed.debit) return true;
  return false;
}

function stripMoneyDecorations(raw: string): { negative: boolean; core: string } {
  const signed = stripDrCrSuffix(raw);
  const trailing = stripTrailingMinus(signed.text);
  const paren = trailing.text.startsWith("(") && trailing.text.endsWith(")");
  const unsigned = paren ? trailing.text.slice(1, -1) : trailing.text;
  const leadingNeg = unsigned.startsWith("-");
  const negative = resolveNegative(paren, trailing.negative, leadingNeg, signed);
  const core = unsigned.replace(/[$€£¥,\s+]/g, "").replace(/^-/, "");
  return { negative, core };
}

function splitDecimalParts(core: string): { whole: string; frac: string } | null {
  if (!/^\d+(?:\.\d+)?$/.test(core)) {
    return null;
  }
  const dot = core.indexOf(".");
  if (dot === -1) {
    return { whole: core, frac: "" };
  }
  return { whole: core.slice(0, dot), frac: core.slice(dot + 1) };
}

function roundFracToCents(frac: string): { cents: number; carry: number } {
  const padded = `${frac}00`.slice(0, CENT_DIGITS);
  let cents = Number(padded);
  const next = frac.charAt(CENT_DIGITS);
  if (next !== "" && Number(next) >= HALF_UP_DIGIT) {
    cents += 1;
  }
  if (cents >= CENTS_PER_DOLLAR) {
    return { cents: cents - CENTS_PER_DOLLAR, carry: 1 };
  }
  return { cents, carry: 0 };
}

function digitsToCents(whole: string, frac: string): number | null {
  const dollars = Number(whole);
  if (!Number.isSafeInteger(dollars)) {
    return null;
  }
  const rounded = roundFracToCents(frac);
  const cents = dollars * CENTS_PER_DOLLAR + rounded.cents + rounded.carry * CENTS_PER_DOLLAR;
  return Number.isSafeInteger(cents) ? cents : null;
}

/**
 * Parses an accounting money string into exact integer cents, or null.
 */
export function parseMoneyToCents(raw: string): number | null {
  const trimmed = raw.trim();
  if (isEmptyMoneyToken(trimmed)) {
    return null;
  }
  const { negative, core } = stripMoneyDecorations(trimmed);
  const parts = splitDecimalParts(core);
  if (parts === null) {
    return null;
  }
  const cents = digitsToCents(parts.whole, parts.frac);
  if (cents === null) {
    return null;
  }
  return negative ? -cents : cents;
}

/**
 * Converts a finite dollar number into integer cents via decimal digits.
 */
export function numberToCents(amount: number): number | null {
  if (!Number.isFinite(amount)) {
    return null;
  }
  return parseMoneyToCents(amount.toFixed(4));
}

/**
 * Converts integer cents to a 2-decimal dollar number for typed workbook cells.
 */
export function centsToDollars(cents: number): number {
  if (!Number.isSafeInteger(cents)) {
    throw new RangeError(`cents must be a safe integer (got ${String(cents)}).`);
  }
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / CENTS_PER_DOLLAR);
  const frac = String(abs % CENTS_PER_DOLLAR).padStart(CENT_DIGITS, "0");
  return Number(`${sign}${whole}.${frac}`);
}

/** Adds two integer-cent amounts. */
export function addCents(left: number, right: number): number {
  const sum = left + right;
  if (!Number.isSafeInteger(sum)) {
    throw new RangeError("cent addition overflowed the safe integer range.");
  }
  return sum;
}

/** Subtracts two integer-cent amounts. */
export function subCents(left: number, right: number): number {
  return addCents(left, -right);
}

/** Formats integer cents as a plain decimal string with grouping commas. */
export function formatCents(cents: number): string {
  const dollars = centsToDollars(cents);
  const negative = dollars < 0;
  const abs = Math.abs(dollars).toFixed(CENT_DIGITS);
  const [whole = "0", frac = "00"] = abs.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${grouped}.${frac}`;
}
