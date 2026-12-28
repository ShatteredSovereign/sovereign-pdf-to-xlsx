import { describe, expect, it } from "vitest";
import { parseTaxForm } from "../src/index.js";
import { parse1099BLots, parse1099BSummary } from "../src/tax1099bLots.js";

const AMAZON_ROC_LOT = [
  "Description of property: 242 sh AMAZON.COM INC AMZN CUSIP 023135106 LOT L0006",
  "Date acquired: 02/12/2026",
  "Date sold or disposed: 07/10/2026",
  "Proceeds: 35,843.81",
  "Cost or other basis: 27,859.19",
  "Wash sale loss disallowed: 0.00",
  "Return of capital basis adjustment: 568.55 (basis reduced)",
].join("\n");

const AMAZON_ROC_TIED = [
  "Form 1099-B Proceeds From Broker 2026",
  AMAZON_ROC_LOT,
  "Total proceeds: 35,843.81",
  "Total cost or other basis: 27,859.19",
  "Total gain or loss: 7,984.62",
].join("\n");

describe("1099-B return-of-capital basis adjustment", () => {
  it("keeps Cost or other basis and captures ROC without raising a summary mismatch", () => {
    const lots = parse1099BLots(AMAZON_ROC_TIED);
    expect(lots).toHaveLength(1);
    expect(lots[0]?.proceedsCents).toBe(3_584_381);
    expect(lots[0]?.basisCents).toBe(2_785_919);
    expect(lots[0]?.rocBasisAdjustmentCents).toBe(56_855);
    expect(lots[0]?.gainLossCents).toBe(798_462);
    expect(lots[0]?.gainLossCents).toBe(3_584_381 - 2_785_919);
    expect(parse1099BSummary(AMAZON_ROC_TIED)).toEqual({
      proceedsCents: 3_584_381,
      basisCents: 2_785_919,
      gainLossCents: 798_462,
    });

    const form = parseTaxForm(AMAZON_ROC_TIED);
    expect(form?.lots).toHaveLength(1);
    expect(form?.lots?.[0]?.basisCents).toBe(2_785_919);
    expect(form?.lots?.[0]?.rocBasisAdjustmentCents).toBe(56_855);
    expect(form?.boxes.find((box) => box.box === "1e")?.amountCents).toBe(2_785_919);
    expect(form?.flags?.filter((flag) => flag.code === "B1099_LOT_SUMMARY_MISMATCH") ?? []).toHaveLength(0);
  });

  it("does not let basis-adjustment or ROC lines overwrite cost basis", () => {
    const text = [
      "Form 1099-B 2026",
      "Description of property: 10 sh AAPL CUSIP 037833100",
      "Date acquired: 01/15/2026",
      "Date sold or disposed: 03/01/2026",
      "Proceeds: 1,000.00",
      "Cost or other basis: 800.00",
      "Basis adjustment: 12.34",
      "Description of property: 5 sh MSFT CUSIP 594918104",
      "Date acquired: 02/01/2026",
      "Date sold or disposed: 04/01/2026",
      "Proceeds: 500.00",
      "Cost or other basis: 450.00",
      "ROC: 7.50 (basis reduced)",
      "Total proceeds: 1,500.00",
      "Total cost or other basis: 1,250.00",
      "Total return of capital basis adjustment: 19.84",
      "Total gain or loss: 250.00",
    ].join("\n");

    const lots = parse1099BLots(text);
    expect(lots).toHaveLength(2);
    expect(lots[0]?.basisCents).toBe(80_000);
    expect(lots[0]?.rocBasisAdjustmentCents).toBe(1_234);
    expect(lots[1]?.basisCents).toBe(45_000);
    expect(lots[1]?.rocBasisAdjustmentCents).toBe(750);
    expect(parse1099BSummary(text)?.basisCents).toBe(125_000);

    const form = parseTaxForm(text);
    expect(form?.flags?.some((flag) => flag.code === "B1099_LOT_SUMMARY_MISMATCH") ?? false).toBe(false);
  });
});
