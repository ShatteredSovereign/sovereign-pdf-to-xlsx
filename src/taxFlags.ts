/**
 * Deterministic tax-form completeness and consistency flags.
 *
 * @packageDocumentation
 */
import type { ParsedTaxForm, TaxFormBox, TaxFormFlag } from "./taxTypes.js";

const SS_TAX_RATE_NUM = 62;
const SS_TAX_RATE_DEN = 1000;
const MEDICARE_TAX_RATE_NUM = 145;
const ADDL_MEDICARE_RATE_NUM = 90;
const MEDICARE_TAX_RATE_DEN = 10_000;
const ADDL_MEDICARE_THRESHOLD_CENTS = 20_000_000;
const TAX_CENT_TOLERANCE = 1;

function mulRateHalfUp(amountCents: number, numerator: number, denominator: number): number {
  const product = amountCents * numerator;
  return Math.floor((product + Math.floor(denominator / 2)) / denominator);
}

/** Statutory maximum employee Social Security tax for a wage-base cap. */
export function ssTaxCapCents(wageBaseCents: number): number {
  return mulRateHalfUp(wageBaseCents, SS_TAX_RATE_NUM, SS_TAX_RATE_DEN);
}

/** Expected employee Medicare tax, including Additional Medicare Tax over $200,000. */
export function expectedMedicareTaxCents(medicareWagesCents: number): number {
  const base = mulRateHalfUp(medicareWagesCents, MEDICARE_TAX_RATE_NUM, MEDICARE_TAX_RATE_DEN);
  const excess = medicareWagesCents - ADDL_MEDICARE_THRESHOLD_CENTS;
  if (excess <= 0) return base;
  return base + mulRateHalfUp(excess, ADDL_MEDICARE_RATE_NUM, MEDICARE_TAX_RATE_DEN);
}

function centsDifferMaterially(left: number, right: number): boolean {
  return Math.abs(left - right) > TAX_CENT_TOLERANCE;
}

const SS_WAGE_BASE_2016_CENTS = 11_850_000;
const SS_WAGE_BASE_2017_CENTS = 12_720_000;
const SS_WAGE_BASE_2018_CENTS = 12_840_000;
const SS_WAGE_BASE_2019_CENTS = 13_290_000;
const SS_WAGE_BASE_2020_CENTS = 13_770_000;
const SS_WAGE_BASE_2021_CENTS = 14_280_000;
const SS_WAGE_BASE_2022_CENTS = 14_700_000;
const SS_WAGE_BASE_2023_CENTS = 16_020_000;
const SS_WAGE_BASE_2024_CENTS = 16_860_000;
const SS_WAGE_BASE_2025_CENTS = 17_610_000;
const SS_WAGE_BASE_2026_CENTS = 18_450_000;

const SS_WAGE_BASE_CENTS: ReadonlyMap<string, number> = new Map([
  ["2016", SS_WAGE_BASE_2016_CENTS], ["2017", SS_WAGE_BASE_2017_CENTS],
  ["2018", SS_WAGE_BASE_2018_CENTS], ["2019", SS_WAGE_BASE_2019_CENTS],
  ["2020", SS_WAGE_BASE_2020_CENTS], ["2021", SS_WAGE_BASE_2021_CENTS],
  ["2022", SS_WAGE_BASE_2022_CENTS], ["2023", SS_WAGE_BASE_2023_CENTS],
  ["2024", SS_WAGE_BASE_2024_CENTS], ["2025", SS_WAGE_BASE_2025_CENTS],
  ["2026", SS_WAGE_BASE_2026_CENTS],
]);

function boxAmount(boxes: readonly TaxFormBox[], box: string): number | undefined {
  return boxes.find((b) => b.box === box)?.amountCents;
}

function wageBaseCap(form: ParsedTaxForm): number | undefined {
  if (form.taxYear === undefined) return undefined;
  return SS_WAGE_BASE_CENTS.get(form.taxYear);
}

function wageBaseFlag(form: ParsedTaxForm): TaxFormFlag | undefined {
  const cap = wageBaseCap(form);
  if (cap === undefined || form.taxYear === undefined) return undefined;
  const wages = boxAmount(form.boxes, "3") ?? 0;
  const tips = boxAmount(form.boxes, "7") ?? 0;
  const total = wages + tips;
  if (total <= cap) return undefined;
  return {
    code: "SS_WAGE_BASE_EXCEEDED",
    severity: "error",
    message: `W-2 Social Security wages plus tips (${String(total)} cents) exceed the ${form.taxYear} wage-base cap (${String(cap)} cents).`,
  };
}

function ssTaxCapFlag(form: ParsedTaxForm): TaxFormFlag | undefined {
  const wageBase = wageBaseCap(form);
  const withheld = boxAmount(form.boxes, "4");
  if (wageBase === undefined || withheld === undefined || form.taxYear === undefined) return undefined;
  const cap = ssTaxCapCents(wageBase);
  if (withheld <= cap) return undefined;
  return {
    code: "SS_TAX_EXCEEDS_CAP",
    severity: "error",
    message: `W-2 Box 4 Social Security tax withheld (${String(withheld)} cents) exceeds the ${form.taxYear} statutory cap (${String(cap)} cents).`,
  };
}

function medicareTaxFlag(form: ParsedTaxForm): TaxFormFlag | undefined {
  const wages = boxAmount(form.boxes, "5");
  const withheld = boxAmount(form.boxes, "6");
  if (wages === undefined || withheld === undefined) return undefined;
  const expected = expectedMedicareTaxCents(wages);
  if (!centsDifferMaterially(withheld, expected)) return undefined;
  return {
    code: "MEDICARE_TAX_MISMATCH",
    severity: "error",
    message: `W-2 Box 6 Medicare tax withheld (${String(withheld)} cents) differs from 1.45% of Box 5 plus Additional Medicare Tax (${String(expected)} cents).`,
  };
}

function qualifiedDividendFlag(form: ParsedTaxForm): TaxFormFlag | undefined {
  const ordinary = boxAmount(form.boxes, "1a");
  const qualified = boxAmount(form.boxes, "1b");
  if (ordinary === undefined || qualified === undefined || qualified <= ordinary) return undefined;
  return {
    code: "QUALIFIED_DIVIDEND_EXCEEDS_ORDINARY",
    severity: "error",
    message: `1099-DIV qualified dividends (${String(qualified)} cents) exceed ordinary dividends (${String(ordinary)} cents).`,
  };
}

function lotSum(form: ParsedTaxForm, key: "proceedsCents" | "basisCents" | "gainLossCents"): number {
  let total = 0;
  for (const lot of form.lots ?? []) {
    total += lot[key] ?? 0;
  }
  return total;
}

function summaryMismatch(
  label: string,
  reported: number | undefined,
  summed: number,
): string | undefined {
  if (reported === undefined || summed === reported) return undefined;
  return `${label} lot sum ${String(summed)} cents != reported summary ${String(reported)} cents`;
}

function lotSummaryFlag(form: ParsedTaxForm): TaxFormFlag | undefined {
  if (form.lots === undefined || form.lots.length === 0 || form.lotSummary === undefined) return undefined;
  const parts = [
    summaryMismatch("Proceeds", form.lotSummary.proceedsCents, lotSum(form, "proceedsCents")),
    summaryMismatch("Basis", form.lotSummary.basisCents, lotSum(form, "basisCents")),
    summaryMismatch("Gain/loss", form.lotSummary.gainLossCents, lotSum(form, "gainLossCents")),
  ].filter((part): part is string => part !== undefined);
  if (parts.length === 0) return undefined;
  return {
    code: "B1099_LOT_SUMMARY_MISMATCH",
    severity: "error",
    message: `1099-B lot totals do not tie to the reported summary to the cent (${parts.join("; ")}).`,
  };
}

function pushFlag(flags: TaxFormFlag[], flag: TaxFormFlag | undefined): void {
  if (flag !== undefined) flags.push(flag);
}

/** Collects completeness and consistency flags for a parsed tax form. */
export function collectTaxFormFlags(form: ParsedTaxForm): TaxFormFlag[] {
  const flags: TaxFormFlag[] = [];
  if (form.kind === "w2") {
    pushFlag(flags, wageBaseFlag(form));
    pushFlag(flags, ssTaxCapFlag(form));
    pushFlag(flags, medicareTaxFlag(form));
  }
  if (form.kind === "1099-div") pushFlag(flags, qualifiedDividendFlag(form));
  if (form.kind === "1099-b") pushFlag(flags, lotSummaryFlag(form));
  return flags;
}

/** Returns a copy of the form with collected flags attached when any exist. */
export function withTaxFormFlags(form: ParsedTaxForm): ParsedTaxForm {
  const flags = collectTaxFormFlags(form);
  return flags.length === 0 ? form : { ...form, flags };
}
