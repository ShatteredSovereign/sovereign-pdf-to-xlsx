/**
 * Deterministic tax-form completeness and consistency flags.
 *
 * @packageDocumentation
 */
import type { ParsedTaxForm, TaxFormBox, TaxFormFlag } from "./taxTypes.js";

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

function wageBaseFlag(form: ParsedTaxForm): TaxFormFlag | undefined {
  if (form.taxYear === undefined) return undefined;
  const cap = SS_WAGE_BASE_CENTS.get(form.taxYear);
  if (cap === undefined) return undefined;
  const wages = boxAmount(form.boxes, "3") ?? 0;
  const tips = boxAmount(form.boxes, "7") ?? 0;
  const total = wages + tips;
  if (total <= cap) return undefined;
  return {
    code: "SS_WAGE_BASE_EXCEEDED",
    message: `W-2 Social Security wages plus tips (${String(total)} cents) exceed the ${form.taxYear} wage-base cap (${String(cap)} cents).`,
  };
}

function qualifiedDividendFlag(form: ParsedTaxForm): TaxFormFlag | undefined {
  const ordinary = boxAmount(form.boxes, "1a");
  const qualified = boxAmount(form.boxes, "1b");
  if (ordinary === undefined || qualified === undefined || qualified <= ordinary) return undefined;
  return {
    code: "QUALIFIED_DIVIDEND_EXCEEDS_ORDINARY",
    message: `1099-DIV qualified dividends (${String(qualified)} cents) exceed ordinary dividends (${String(ordinary)} cents).`,
  };
}

/** Collects completeness and consistency flags for a parsed tax form. */
export function collectTaxFormFlags(form: ParsedTaxForm): TaxFormFlag[] {
  const flags: TaxFormFlag[] = [];
  if (form.kind === "w2") {
    const wage = wageBaseFlag(form);
    if (wage !== undefined) flags.push(wage);
  }
  if (form.kind === "1099-div") {
    const div = qualifiedDividendFlag(form);
    if (div !== undefined) flags.push(div);
  }
  return flags;
}

/** Returns a copy of the form with collected flags attached when any exist. */
export function withTaxFormFlags(form: ParsedTaxForm): ParsedTaxForm {
  const flags = collectTaxFormFlags(form);
  return flags.length === 0 ? form : { ...form, flags };
}
