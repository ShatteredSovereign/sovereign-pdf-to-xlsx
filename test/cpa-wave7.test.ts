import { describe, expect, it } from "vitest";
import { parseTaxForm } from "../src/index.js";
import { parse1099BLots, parse1099BSummary } from "../src/tax1099bLots.js";

const SINGLE_LABELED_TERM_AFTER = [
  "Form 1099-B 2026",
  "Payer name: Broker Co",
  "Box 1a Description of property: 10 sh XYZ",
  "Box 1b Date acquired: 01/15/2026",
  "Box 1c Date sold or disposed: 03/01/2026",
  "Box 1d Proceeds: 1,000.00",
  "Box 1e Cost or other basis: 800.00",
  "Box 1g Wash sale loss disallowed: 25.00",
  "Short-term",
].join("\n");

const SINGLE_LABELED_LONG_TERM_AFTER = [
  "Form 1099-B 2026",
  "Description of property: 20 sh IBM CUSIP 459200101",
  "Date acquired: 01/10/2024",
  "Date sold or disposed: 06/01/2026",
  "Proceeds: 2,000.00",
  "Cost or other basis: 1,500.00",
  "Box 2: Long-term",
].join("\n");

const LABELED_MULTI_SECTION = [
  "Form 1099-B Proceeds From Broker 2026",
  "Short-Term Covered",
  "Description of property: 10 sh AAPL CUSIP 037833100",
  "Date acquired: 01/15/2026",
  "Date sold or disposed: 03/01/2026",
  "Proceeds: 1,000.00",
  "Cost or other basis: 800.00",
  "Wash sale loss disallowed: 0.00",
  "Description of property: 5 sh MSFT CUSIP 594918104",
  "Date acquired: 02/01/2026",
  "Date sold or disposed: 04/01/2026",
  "Proceeds: 500.00",
  "Cost or other basis: 450.00",
  "Wash sale loss disallowed: 25.00",
  "Long-Term Noncovered",
  "Description of property: 20 sh IBM CUSIP 459200101",
  "Date acquired: 01/10/2024",
  "Date sold or disposed: 06/01/2026",
  "Proceeds: 2,000.00",
  "Cost or other basis: 1,500.00",
  "Description of property: 8 sh ORCL CUSIP 68389X105",
  "Date acquired: 03/01/2023",
  "Date sold or disposed: 07/15/2026",
  "Proceeds: 800.00",
  "Cost or other basis: 900.00",
  "Total proceeds: 4,300.00",
  "Total cost or other basis: 3,650.00",
  "Total gain or loss: 675.00",
].join("\n");

const INLINE_LABELED_FIVE = [
  "Form 1099-B Proceeds From Broker 2026",
  "Short-term covered",
  "100 sh AAPL Proceeds $1,500.00 Basis $850.00",
  "10 sh MSFT Proceeds $2,200.00 Basis $2,000.00 Wash $50.00",
  "5 sh NVDA Proceeds $900.00 Basis $1,000.00",
  "20 sh IBM Proceeds $3,000.00 Cost $2,400.00",
  "15 sh AMZN Proceeds $1,250.50 Basis $1,250.50 Gain $0.00",
  "Total proceeds: 8,850.50",
  "Total cost or other basis: 7,500.50",
  "Total gain or loss: 1,400.00",
].join("\n");

const CATEGORY_SUMMARY_ROWS = [
  "Form 1099-B Proceeds From Broker 2026",
  "100 sh AAPL Proceeds $1,500.00 Basis $850.00",
  "10 sh MSFT Proceeds $2,200.00 Basis $2,000.00 Wash $50.00",
  "Total Short-Term Covered  3,700.00  2,850.00  50.00  900.00",
  "Category A  3,700.00  2,850.00  50.00",
  "5 sh NVDA Proceeds $900.00 Basis $1,000.00",
  "Subtotal Long-Term Noncovered  900.00  1,000.00  0.00  -100.00",
  "Category A Total  4,600.00  3,850.00",
  "Short-Term Covered  3,700.00  2,850.00",
  "Total proceeds: 4,600.00",
  "Total cost or other basis: 3,850.00",
  "Total gain or loss: 800.00",
].join("\n");

function lotMoney(lots: ReturnType<typeof parse1099BLots>): {
  proceeds: number;
  basis: number;
  wash: number;
  gain: number;
} {
  return lots.reduce(
    (acc, lot) => ({
      proceeds: acc.proceeds + (lot.proceedsCents ?? 0),
      basis: acc.basis + (lot.basisCents ?? 0),
      wash: acc.wash + (lot.washSaleCents ?? 0),
      gain: acc.gain + (lot.gainLossCents ?? 0),
    }),
    { proceeds: 0, basis: 0, wash: 0, gain: 0 },
  );
}

describe("P2-1 Box 2 term after a single labeled 1099-B lot", () => {
  it("applies a trailing Short-term Box 2 line to the labeled lot", () => {
    const lots = parse1099BLots(SINGLE_LABELED_TERM_AFTER);
    expect(lots).toHaveLength(1);
    expect(lots[0]).toMatchObject({
      description: "10 sh XYZ",
      proceedsCents: 100_000,
      basisCents: 80_000,
      washSaleCents: 2_500,
      gainLossCents: 22_500,
      term: "short-term",
    });
    const form = parseTaxForm(SINGLE_LABELED_TERM_AFTER);
    expect(form?.lots?.[0]?.term).toBe("short-term");
    expect(form?.boxes.find((b) => b.box === "2")?.text).toBe("short-term");
  });

  it("backfills Box 2 onto every unlabeled lot when the term line follows the last lot", () => {
    const text = [
      "Form 1099-B 2026",
      "Description of property: 10 sh AAPL",
      "Proceeds: 1,000.00",
      "Cost or other basis: 800.00",
      "Description of property: 5 sh MSFT",
      "Proceeds: 500.00",
      "Cost or other basis: 450.00",
      "Covered",
      "Short-term",
    ].join("\n");
    const lots = parse1099BLots(text);
    expect(lots).toHaveLength(2);
    expect(lots.every((lot) => lot.term === "short-term" && lot.covered === true)).toBe(true);
  });

  it("applies a trailing Long-term Box 2 line to the labeled lot", () => {
    const lots = parse1099BLots(SINGLE_LABELED_LONG_TERM_AFTER);
    expect(lots).toHaveLength(1);
    expect(lots[0]?.term).toBe("long-term");
    expect(lots[0]?.cusip).toBe("459200101");
    expect(lots[0]?.gainLossCents).toBe(50_000);
  });

  it("keeps labeled-block section transitions and inline 5-lot parsing", () => {
    const sectionLots = parse1099BLots(LABELED_MULTI_SECTION);
    expect(sectionLots).toHaveLength(4);
    expect(sectionLots[1]?.term).toBe("short-term");
    expect(sectionLots[1]?.covered).toBe(true);
    expect(sectionLots[2]?.term).toBe("long-term");
    expect(sectionLots[2]?.covered).toBe(false);
    const inlineLots = parse1099BLots(INLINE_LABELED_FIVE);
    expect(inlineLots).toHaveLength(5);
    expect(inlineLots.every((lot) => lot.term === "short-term" && lot.covered === true)).toBe(true);
    expect(lotMoney(inlineLots)).toEqual({
      proceeds: 885_050,
      basis: 750_050,
      wash: 5_000,
      gain: 140_000,
    });
  });
});

describe("P2-2 category and summary rows are not lots", () => {
  it("excludes category, subtotal, and summary rows and ties remaining lots to the cent", () => {
    const lots = parse1099BLots(CATEGORY_SUMMARY_ROWS);
    expect(lots).toHaveLength(3);
    expect(lots.map((lot) => lot.description)).toEqual(["100 sh AAPL", "10 sh MSFT", "5 sh NVDA"]);
    expect(lots.some((lot) => (lot.description ?? "").toLowerCase().includes("total"))).toBe(false);
    expect(lots.some((lot) => (lot.description ?? "").toLowerCase().includes("category"))).toBe(false);
    expect(lotMoney(lots)).toEqual({
      proceeds: 460_000,
      basis: 385_000,
      wash: 5_000,
      gain: 80_000,
    });
    expect(parse1099BSummary(CATEGORY_SUMMARY_ROWS)).toEqual({
      proceedsCents: 460_000,
      basisCents: 385_000,
      gainLossCents: 80_000,
    });
    const form = parseTaxForm(CATEGORY_SUMMARY_ROWS);
    expect(form?.lots).toHaveLength(3);
    expect(form?.boxes.find((b) => b.box === "1d")?.amountCents).toBe(460_000);
    expect(form?.boxes.find((b) => b.box === "1e")?.amountCents).toBe(385_000);
    expect(form?.flags?.some((f) => f.code === "B1099_LOT_SUMMARY_MISMATCH") ?? false).toBe(false);
  });
});
