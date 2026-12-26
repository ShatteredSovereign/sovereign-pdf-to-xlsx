import { describe, expect, it } from "vitest";
import { parseTaxForm } from "../src/index.js";
import { parse1099BLots, parse1099BSummary } from "../src/tax1099bLots.js";

const INLINE_LABELED_FIVE = [
  "Form 1099-B Proceeds From Broker 2026",
  "Payer name: Broker Co",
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

const INLINE_POSITIONAL_FIVE = [
  "Form 1099-B Proceeds From Broker 2026",
  "Short-term covered",
  "100 sh AAPL  1,500.00  850.00",
  "10 sh MSFT  2,200.00  2,000.00  50.00",
  "5 sh NVDA  900.00  1,000.00  0.00  -100.00",
  "20 sh IBM  3,000.00  2,400.00  0.00  600.00",
  "15 sh AMZN  1,250.50  1,250.50  0.00  0.00",
  "Total proceeds: 8,850.50",
  "Total cost or other basis: 7,500.50",
  "Total gain or loss: 1,400.00",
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

const TABULAR_FIVE = [
  "Form 1099-B 2026",
  "Long-term noncovered",
  "AAPL CUSIP 037833100  01/15/2024  03/01/2026  1,500.00  850.00  0.00",
  "MSFT CUSIP 594918104  02/01/2024  04/01/2026  2,200.00  2,000.00  50.00",
  "NVDA CUSIP 67066G104  03/10/2023  05/12/2026  900.00  1,000.00  0.00",
  "IBM CUSIP 459200101  01/10/2024  06/01/2026  3,000.00  2,400.00  0.00",
  "AMZN CUSIP 023135106  04/20/2023  07/15/2026  1,250.50  1,250.50  0.00",
  "Summary proceeds: 8,850.50",
  "Summary cost basis: 7,500.50",
  "Summary gain or loss: 1,400.00",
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

describe("P1-1 inline date-less 1099-B lots", () => {
  it("parses five labeled single-line lots and ties proceeds, basis, wash, and gain to the summary", () => {
    const lots = parse1099BLots(INLINE_LABELED_FIVE);
    expect(lots).toHaveLength(5);
    expect(lots[0]).toMatchObject({
      description: "100 sh AAPL",
      proceedsCents: 150_000,
      basisCents: 85_000,
      washSaleCents: 0,
      gainLossCents: 65_000,
      term: "short-term",
      covered: true,
    });
    expect(lots[1]?.washSaleCents).toBe(5_000);
    expect(lots[1]?.gainLossCents).toBe(25_000);
    expect(lots[2]?.proceedsCents).toBe(90_000);
    expect(lots[2]?.basisCents).toBe(100_000);
    expect(lots[2]?.washSaleCents).toBe(0);
    expect(lots[2]?.gainLossCents).toBe(-10_000);
    expect(lots[3]?.basisCents).toBe(240_000);
    expect(lots[4]?.proceedsCents).toBe(125_050);
    expect(lots[4]?.washSaleCents).toBe(0);
    expect(lotMoney(lots)).toEqual({
      proceeds: 885_050,
      basis: 750_050,
      wash: 5_000,
      gain: 140_000,
    });
    expect(parse1099BSummary(INLINE_LABELED_FIVE)).toEqual({
      proceedsCents: 885_050,
      basisCents: 750_050,
      gainLossCents: 140_000,
    });
    const form = parseTaxForm(INLINE_LABELED_FIVE);
    expect(form?.lots).toHaveLength(5);
    expect(form?.boxes.find((b) => b.box === "1d")?.amountCents).toBe(885_050);
    expect(form?.boxes.find((b) => b.box === "1e")?.amountCents).toBe(750_050);
    expect(form?.flags?.some((f) => f.code === "B1099_LOT_SUMMARY_MISMATCH") ?? false).toBe(false);
  });

  it("parses five positional single-line lots without copying basis into wash", () => {
    const lots = parse1099BLots(INLINE_POSITIONAL_FIVE);
    expect(lots).toHaveLength(5);
    expect(lots[0]).toMatchObject({
      description: "100 sh AAPL",
      proceedsCents: 150_000,
      basisCents: 85_000,
      washSaleCents: 0,
      gainLossCents: 65_000,
    });
    expect(lots[1]?.washSaleCents).toBe(5_000);
    expect(lots[2]?.washSaleCents).toBe(0);
    expect(lots[4]?.gainLossCents).toBe(0);
    expect(lotMoney(lots)).toEqual({
      proceeds: 885_050,
      basis: 750_050,
      wash: 5_000,
      gain: 140_000,
    });
    const form = parseTaxForm(INLINE_POSITIONAL_FIVE);
    expect(form?.lots).toHaveLength(5);
    expect(form?.flags?.some((f) => f.code === "B1099_LOT_SUMMARY_MISMATCH") ?? false).toBe(false);
  });
});

describe("P1-2 labeled-block 1099-B section transitions", () => {
  it("keeps section 1 term and covered status on the last lot before the next header", () => {
    const lots = parse1099BLots(LABELED_MULTI_SECTION);
    expect(lots).toHaveLength(4);
    expect(lots[0]?.term).toBe("short-term");
    expect(lots[0]?.covered).toBe(true);
    expect(lots[1]?.description).toBe("5 sh MSFT CUSIP 594918104");
    expect(lots[1]?.term).toBe("short-term");
    expect(lots[1]?.covered).toBe(true);
    expect(lots[1]?.washSaleCents).toBe(2_500);
    expect(lots[2]?.description).toBe("20 sh IBM CUSIP 459200101");
    expect(lots[2]?.term).toBe("long-term");
    expect(lots[2]?.covered).toBe(false);
    expect(lots[3]?.term).toBe("long-term");
    expect(lots[3]?.covered).toBe(false);
    expect(lotMoney(lots)).toEqual({
      proceeds: 430_000,
      basis: 365_000,
      wash: 2_500,
      gain: 67_500,
    });
    const form = parseTaxForm(LABELED_MULTI_SECTION);
    expect(form?.lots?.[1]?.term).toBe("short-term");
    expect(form?.lots?.[1]?.covered).toBe(true);
    expect(form?.lots?.[2]?.term).toBe("long-term");
    expect(form?.lots?.[2]?.covered).toBe(false);
    expect(form?.flags?.some((f) => f.code === "B1099_LOT_SUMMARY_MISMATCH") ?? false).toBe(false);
  });
});

describe("tabular 5-lot 1099-B regression", () => {
  it("still parses five dated tabular lots and ties the summary to the cent", () => {
    const lots = parse1099BLots(TABULAR_FIVE);
    expect(lots).toHaveLength(5);
    expect(lots[0]?.dateAcquired).toBe("2024-01-15");
    expect(lots[0]?.dateSold).toBe("2026-03-01");
    expect(lots[0]?.proceedsCents).toBe(150_000);
    expect(lots[0]?.basisCents).toBe(85_000);
    expect(lots[0]?.cusip).toBe("037833100");
    expect(lots[0]?.term).toBe("long-term");
    expect(lots[0]?.covered).toBe(false);
    expect(lots[1]?.washSaleCents).toBe(5_000);
    expect(lots[4]?.proceedsCents).toBe(125_050);
    expect(lotMoney(lots)).toEqual({
      proceeds: 885_050,
      basis: 750_050,
      wash: 5_000,
      gain: 140_000,
    });
    const form = parseTaxForm(TABULAR_FIVE);
    expect(form?.lots).toHaveLength(5);
    expect(form?.flags?.some((f) => f.code === "B1099_LOT_SUMMARY_MISMATCH") ?? false).toBe(false);
  });
});
