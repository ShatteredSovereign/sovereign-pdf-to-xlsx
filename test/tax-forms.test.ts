import { describe, expect, it } from "vitest";
import {
  detectTaxFormKind,
  isValidEin,
  isValidSsn,
  neutralizeSpreadsheetFormula,
  parseTaxForm,
  runPipeline,
} from "../src/index.js";
import { readZipEntries } from "../src/zipWriter.js";

const W2 = `
Form W-2 Wage and Tax Statement 2026
Employer name: Acme LLC
Employer EIN: 12-3456789
Employee name: Jane Doe
Employee SSN: 123-45-6789
Box 1 Wages, tips, other compensation: 50,000.00
Box 2 Federal income tax withheld: 5,000.00
Box 3 Social security wages: 50,000.00
Box 4 Social security tax withheld: 3,100.00
Box 5 Medicare wages and tips: 50,000.00
Box 6 Medicare tax withheld: 725.00
Box 7 Social security tips: 0.00
Box 8 Allocated tips: 0.00
Box 10 Dependent care benefits: 0.00
Box 11 Nonqualified plans: 0.00
Box 12a D 1,000.00
Box 13 Retirement plan: yes
Box 14 Other: 0.00
Box 15 State / Employer's state ID: CA 123
Box 16 State wages, tips, etc.: 50,000.00
Box 17 State income tax: 2,000.00
Box 18 Local wages, tips, etc.: 0.00
Box 19 Local income tax: 0.00
Box 20 Locality name: None
`;

function formText(kindLine: string, extra: string): string {
  return `${kindLine}\nPayer name: Bank Co\nPayer TIN: 98-7654321\nRecipient name: Jane Doe\nRecipient SSN: 123-45-6789\n${extra}`;
}

describe("TIN masking", () => {
  it("validates and rejects malformed identifiers", () => {
    expect(isValidSsn("123-45-6789")).toBe(true);
    expect(isValidSsn("000-12-3456")).toBe(false);
    expect(isValidSsn("666-12-3456")).toBe(false);
    expect(isValidEin("12-3456789")).toBe(true);
    expect(isValidEin("00-0000000")).toBe(false);
  });
});

describe("tax form parsers", () => {
  it("parses W-2 boxes 1-20 and masks TINs", async () => {
    expect(detectTaxFormKind(W2)).toBe("w2");
    const form = parseTaxForm(W2);
    expect(form?.kind).toBe("w2");
    expect(form?.payerTin?.masked).toBe("**-***6789");
    expect(form?.recipientTin?.masked).toBe("***-**-6789");
    expect(form?.payerTin?.valid).toBe(true);
    expect(form?.recipientTin?.valid).toBe(true);
    expect(form?.boxes.find((b) => b.box === "1")?.amountCents).toBe(5_000_000);
    expect(form?.boxes.some((b) => b.box === "16")).toBe(true);
    expect(JSON.stringify(form)).not.toContain("123-45-6789");
    expect(JSON.stringify(form)).not.toContain("12-3456789");

    const pipe = await runPipeline({
      sourceName: "w2.json",
      tables: [],
      rawText: W2,
    });
    expect(pipe.taxForm?.kind).toBe("w2");
    expect(pipe.workbook.sheetNames).toContain("Tax Form");
    const sheet5 = new TextDecoder().decode(readZipEntries(pipe.workbook.buffer).get("xl/worksheets/sheet5.xml"));
    expect(sheet5).toContain("***-**-6789");
    expect(sheet5).not.toContain("123-45-6789");
  });

  it("parses 1099-NEC, 1099-MISC, 1099-INT, and 1099-DIV", () => {
    const nec = parseTaxForm(formText("Form 1099-NEC", "Box 1 Nonemployee compensation: 1,200.00\nBox 4 Federal income tax withheld: 0.00"));
    expect(nec?.kind).toBe("1099-nec");
    expect(nec?.boxes.find((b) => b.box === "1")?.amountCents).toBe(120000);

    const misc = parseTaxForm(formText("Form 1099-MISC", "Box 1 Rents: 800.00\nBox 2 Royalties: 50.00"));
    expect(misc?.kind).toBe("1099-misc");
    expect(misc?.boxes.find((b) => b.box === "1")?.amountCents).toBe(80000);

    const int = parseTaxForm(formText("Form 1099-INT", "Box 1 Interest income: 12.34\nBox 8 Tax-exempt interest: 1.00"));
    expect(int?.kind).toBe("1099-int");
    expect(int?.boxes.find((b) => b.box === "1")?.amountCents).toBe(1234);

    const div = parseTaxForm(formText("Form 1099-DIV", "Box 1a Total ordinary dividends: 40.00\nBox 1b Qualified dividends: 30.00"));
    expect(div?.kind).toBe("1099-div");
    expect(div?.boxes.find((b) => b.box === "1a")?.amountCents).toBe(4000);
  });

  it("parses Schedule K-1 for Forms 1065 and 1120-S", () => {
    const k1065 = parseTaxForm([
      "Schedule K-1 (Form 1065) 2026",
      "Partnership name: Oak Partners",
      "Partnership EIN: 12-3456789",
      "Partner name: Jane Doe",
      "Partner SSN: 123-45-6789",
      "Box 1 Ordinary business income (loss): 10,000.00",
      "Box 4c Total guaranteed payments: 2,000.00",
      "Box 19 Distributions: 1,500.00",
    ].join("\n"));
    expect(k1065?.kind).toBe("k1-1065");
    expect(k1065?.boxes.find((b) => b.box === "1")?.amountCents).toBe(1_000_000);
    expect(k1065?.boxes.find((b) => b.box === "4c")?.amountCents).toBe(200000);
    expect(k1065?.recipientTin?.masked).toBe("***-**-6789");

    const k1120 = parseTaxForm([
      "Schedule K-1 (Form 1120-S) 2026",
      "Corporation name: Pine Inc",
      "EIN: 12-3456789",
      "Shareholder name: Jane Doe",
      "Shareholder SSN: 123-45-6789",
      "Box 1 Ordinary business income (loss): 7,500.00",
      "Box 16 Distributions: 500.00",
    ].join("\n"));
    expect(k1120?.kind).toBe("k1-1120s");
    expect(k1120?.boxes.find((b) => b.box === "1")?.amountCents).toBe(750000);
    expect(k1120?.boxes.find((b) => b.box === "16d")?.amountCents).toBe(50000);
  });

  it("neutralizes formula injection in tax-form text cells", async () => {
    const poisoned = W2.replace("Box 14 Other: 0.00", "Box 14 Other: =CMD|'/C calc'!A0");
    expect(neutralizeSpreadsheetFormula("=CMD|'/C calc'!A0")).toBe("'=CMD|'/C calc'!A0");
    const pipe = await runPipeline({ sourceName: "w2-poison.json", tables: [], rawText: poisoned });
    const sheet1 = new TextDecoder().decode(readZipEntries(pipe.workbook.buffer).get("xl/worksheets/sheet1.xml"));
    const sheet5 = new TextDecoder().decode(readZipEntries(pipe.workbook.buffer).get("xl/worksheets/sheet5.xml"));
    expect(sheet1.includes("=CMD") || sheet5.includes("=CMD")).toBe(true);
    expect(sheet1.includes("&apos;=CMD") || sheet5.includes("&apos;=CMD") || sheet1.includes("'=CMD") || sheet5.includes("'=CMD")).toBe(true);
  });
});
