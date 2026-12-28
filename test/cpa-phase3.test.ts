import { describe, expect, it } from "vitest";
import { parseTaxForm } from "../src/index.js";
import { parse1099BLots, parse1099BSummary } from "../src/tax1099bLots.js";
import { isSummaryLine } from "../src/tax1099bSummary.js";

const TOTAL_NAME_LOTS = [
  "Form 1099-B Proceeds From Broker 2026",
  "Short-term covered",
  "VANGUARD TOTAL STK ETF  01/15/2026  03/01/2026  1,500.00  850.00  0.00",
  "TOTALENERGIES SE  02/01/2026  04/01/2026  2,000.00  1,800.00  0.00",
  "FIDELITY TOTAL MARKET INDEX  03/01/2026  05/01/2026  900.00  800.00  0.00",
  "VANGUARD TOTAL STK ETF Proceeds $1,100.00 Basis $1,000.00",
  "Description of property: TOTALENERGIES SE ADR",
  "Date acquired: 01/20/2026",
  "Date sold or disposed: 04/20/2026",
  "Proceeds: 700.00",
  "Cost or other basis: 650.00",
  "Total Short-Term Covered  6,200.00  5,100.00  0.00  1,100.00",
  "Total proceeds: 6,200.00",
  "Total cost or other basis: 5,100.00",
  "Total gain or loss: 1,100.00",
].join("\n");

const WASH_BEFORE_GAIN = [
  "Form 1099-B 2026",
  "100 sh AAPL Proceeds $2,000.00 Basis $1,500.00 Wash $50.00",
  "Total proceeds: 2,000.00",
  "Total cost or other basis: 1,500.00",
  "Total wash sale loss disallowed (Box 1g): 50.00",
  "Total gain or loss: 550.00",
].join("\n");

const SUMMARY_THREE_COL = [
  "Form 1099-B 2026",
  "Year-end summary",
  "Proceeds  Cost Basis  Gain/Loss",
  "Total  4,600.00  3,850.00  800.00",
].join("\n");

const SUMMARY_FOUR_COL = [
  "Form 1099-B 2026",
  "Year-end summary",
  "Proceeds  Cost Basis  Wash Sale 1g  Gain/Loss",
  "Total  4,600.00  3,850.00  50.00  800.00",
].join("\n");

const SUMMARY_COMBINED_FOUR = [
  "Form 1099-B 2026",
  "Year-end summary Proceeds 4,600.00 Basis 3,850.00 Wash Sale Box 1g 50.00 Gain/Loss 800.00",
].join("\n");

const BOX_1F_AND_MUNI = [
  "Form 1099-B 2026",
  "Long-term covered",
  "Description of property: 10 sh ACME CORP BOND",
  "Date acquired: 01/10/2024",
  "Date sold or disposed: 06/01/2026",
  "Proceeds: 1,050.00",
  "Cost or other basis: 1,000.00",
  "Box 1f Accrued market discount: 12.50",
  "Municipal Bonds Tax-Exempt",
  "CA MUNI TAX-EXEMPT BOND  02/01/2023  07/15/2026  2,000.00  1,950.00  0.00",
  "NY MUNICIPAL BOND Proceeds $1,500.00 Basis $1,480.00 Market discount $8.00",
  "Total proceeds: 4,550.00",
  "Total cost or other basis: 4,430.00",
  "Total gain or loss: 120.00",
].join("\n");

const BOX_1F_COLUMN = [
  "Form 1099-B 2026",
  "Short-term covered",
  "Description  Date acquired  Date sold  Proceeds  Basis  Accrued market discount  Wash sale  Gain/Loss",
  "XYZ CORP BOND  01/15/2026  03/01/2026  1,020.00  1,000.00  15.00  0.00  20.00",
  "Total proceeds: 1,020.00",
  "Total cost or other basis: 1,000.00",
  "Total gain or loss: 20.00",
].join("\n");

describe("Phase 3 TOTAL security names are real lots", () => {
  it("keeps VANGUARD TOTAL STK ETF, TOTALENERGIES, and FIDELITY TOTAL MARKET INDEX", () => {
    expect(isSummaryLine("VANGUARD TOTAL STK ETF  01/15/2026  03/01/2026  1,500.00  850.00  0.00")).toBe(false);
    expect(isSummaryLine("TOTALENERGIES SE  02/01/2026  04/01/2026  2,000.00  1,800.00  0.00")).toBe(false);
    expect(isSummaryLine("FIDELITY TOTAL MARKET INDEX Proceeds $900.00 Basis $800.00")).toBe(false);
    expect(isSummaryLine("Total Short-Term Covered  6,200.00  5,100.00  0.00  1,100.00")).toBe(true);
    expect(isSummaryLine("Subtotal Long-Term Noncovered  900.00  1,000.00")).toBe(true);
    expect(isSummaryLine("Short-Term Total  1,000.00  800.00")).toBe(true);
    expect(isSummaryLine("Category Total  4,600.00  3,850.00")).toBe(true);

    const lots = parse1099BLots(TOTAL_NAME_LOTS);
    expect(lots).toHaveLength(5);
    expect(lots.map((lot) => lot.description)).toEqual([
      "VANGUARD TOTAL STK ETF",
      "TOTALENERGIES SE",
      "FIDELITY TOTAL MARKET INDEX",
      "VANGUARD TOTAL STK ETF",
      "TOTALENERGIES SE ADR",
    ]);
    expect(lots[0]?.proceedsCents).toBe(150_000);
    expect(lots[1]?.basisCents).toBe(180_000);
    expect(lots[3]?.proceedsCents).toBe(110_000);
    expect(lots[4]?.dateAcquired).toBe("2026-01-20");
    const form = parseTaxForm(TOTAL_NAME_LOTS);
    expect(form?.lots).toHaveLength(5);
    expect(form?.flags?.some((f) => f.code === "B1099_LOT_SUMMARY_MISMATCH") ?? false).toBe(false);
  });
});

describe("Phase 3 year-end summary totals", () => {
  it("reads gain/loss after a Box 1g wash-sale line instead of the wash-sale amount", () => {
    expect(parse1099BSummary(WASH_BEFORE_GAIN)).toEqual({
      proceedsCents: 200_000,
      basisCents: 150_000,
      gainLossCents: 55_000,
    });
    const form = parseTaxForm(WASH_BEFORE_GAIN);
    expect(form?.lotSummary?.gainLossCents).toBe(55_000);
    expect(form?.flags?.some((f) => f.code === "B1099_LOT_SUMMARY_MISMATCH") ?? false).toBe(false);
  });

  it("parses 3-column Proceeds/Basis/Gain-Loss summary totals", () => {
    expect(parse1099BSummary(SUMMARY_THREE_COL)).toEqual({
      proceedsCents: 460_000,
      basisCents: 385_000,
      gainLossCents: 80_000,
    });
  });

  it("parses 4-column Proceeds/Basis/Wash Sale 1g/Gain-Loss summary totals", () => {
    expect(parse1099BSummary(SUMMARY_FOUR_COL)).toEqual({
      proceedsCents: 460_000,
      basisCents: 385_000,
      gainLossCents: 80_000,
    });
    expect(parse1099BSummary(SUMMARY_COMBINED_FOUR)).toEqual({
      proceedsCents: 460_000,
      basisCents: 385_000,
      gainLossCents: 80_000,
    });
  });
});

describe("Phase 3 Box 1f market discount and municipal tax-exempt lots", () => {
  it("captures Box 1f market discount and municipal tax-exempt markers", () => {
    const lots = parse1099BLots(BOX_1F_AND_MUNI);
    expect(lots).toHaveLength(3);
    expect(lots[0]?.marketDiscountCents).toBe(1_250);
    expect(lots[0]?.isMunicipalTaxExempt).toBeUndefined();
    expect(lots[1]?.description).toContain("CA MUNI");
    expect(lots[1]?.isMunicipalTaxExempt).toBe(true);
    expect(lots[2]?.marketDiscountCents).toBe(800);
    expect(lots[2]?.isMunicipalTaxExempt).toBe(true);
    const form = parseTaxForm(BOX_1F_AND_MUNI);
    expect(form?.boxes.find((b) => b.box === "1f")?.amountCents).toBe(2_050);
  });

  it("reads Box 1f from a market-discount table column", () => {
    const lots = parse1099BLots(BOX_1F_COLUMN);
    expect(lots).toHaveLength(1);
    expect(lots[0]?.proceedsCents).toBe(102_000);
    expect(lots[0]?.basisCents).toBe(100_000);
    expect(lots[0]?.marketDiscountCents).toBe(1_500);
    expect(lots[0]?.washSaleCents).toBe(0);
  });

  it("clears municipal context on a later taxable section and ignores non-word muni substrings", () => {
    const text = [
      "Form 1099-B 2026",
      "Municipal Bonds",
      "CA MUNI BOND Proceeds $1,000.00 Basis $990.00",
      "Short-term covered",
      "IMMUNI SHARES Proceeds $500.00 Basis $400.00",
      "Tax exempt note Proceeds $200.00 Basis $190.00",
    ].join("\n");
    const lots = parse1099BLots(text);
    expect(lots).toHaveLength(3);
    expect(lots[0]?.isMunicipalTaxExempt).toBe(true);
    expect(lots[1]?.isMunicipalTaxExempt).toBeUndefined();
    expect(lots[2]?.isMunicipalTaxExempt).toBe(true);
  });
});
