import { describe, expect, it } from "vitest";
import {
  parseBankStatementText,
  parseJsonDocument,
  parseMoneyToCents,
  prepareFinancialDocument,
  reconcileBankStatement,
  runPipeline,
  stitchBankStatementDocument,
} from "../src/index.js";
import { readZipEntries } from "../src/zipWriter.js";
import type { ExtractedDocument } from "../src/index.js";

const PAGE1 = [
  "FIRST NATIONAL BANK",
  "Opening Balance: $1,000.00",
  "Date  Description  Debit  Credit  Balance",
  "12/01/2026  ACH Deposit    200.00  1,200.00",
  "12/02/2026  Utilities  50.00    1,150.00",
  "Page 1 of 2",
].join("\n");

const PAGE2 = [
  "FIRST NATIONAL BANK",
  "Date  Description  Debit  Credit  Balance",
  "12/15/2026  Payroll    500.00  1,650.00",
  "Closing Balance: $1,650.00",
  "Page 2 of 2",
].join("\n");

function twoPageDoc(): ExtractedDocument {
  return parseJsonDocument(
    JSON.stringify({
      sourceName: "stmt.pdf",
      extractor: "sovereign-pdf-extract",
      pages: [{ page: 1, text: PAGE1 }, { page: 2, text: PAGE2 }],
    }),
    "stmt.json",
  );
}

describe("integer-cent money", () => {
  it("parses currency strings without float drift", () => {
    expect(parseMoneyToCents("$1,234.56")).toBe(123456);
    expect(parseMoneyToCents("(450.00)")).toBe(-45000);
    expect(parseMoneyToCents("19.99")).toBe(1999);
    expect(parseMoneyToCents("0.10")).toBe(10);
    expect(parseMoneyToCents("")).toBeNull();
  });
});

describe("multi-page bank statements", () => {
  it("stitches repeated headers and ties out a balanced two-page statement", async () => {
    const doc = twoPageDoc();
    expect(doc.tables[0]?.rows).toHaveLength(3);
    expect(doc.tables[0]?.openingBalance).toBe(1000);
    expect(doc.tables[0]?.closingBalance).toBe(1650);
    const rec = reconcileBankStatement(doc);
    expect(rec.status).toBe("balanced");
    expect(rec.balanced).toBe(true);
    expect(rec.discrepancyCents).toBe(0);
    expect(rec.period?.creditsCents).toBe(70000);
    expect(rec.period?.debitsCents).toBe(5000);

    const pipe = await runPipeline(doc, { now: () => new Date("2026-12-26T00:00:00Z") });
    expect(pipe.reconciliation.balanced).toBe(true);
    const sheet4 = new TextDecoder().decode(readZipEntries(pipe.workbook.buffer).get("xl/worksheets/sheet4.xml"));
    expect(sheet4).toContain("balanced");
    expect(pipe.workbook.sheetNames).toContain("Reconciliation");
  });

  it("reports the exact offending row and page on an out-of-balance statement", () => {
    const broken = [
      PAGE1,
      "FIRST NATIONAL BANK",
      "Date  Description  Debit  Credit  Balance",
      "12/15/2026  Payroll    500.00  1,640.00",
      "Closing Balance: $1,640.00",
      "Page 2 of 2",
    ].join("\n");
    const doc = parseBankStatementText(broken, "broken.txt");
    expect(doc).not.toBeNull();
    if (doc === null) throw new Error("expected parsed bank statement");
    const rec = reconcileBankStatement(doc);
    expect(rec.balanced).toBe(false);
    expect(rec.status).toBe("discrepancy");
    expect(rec.offendingRowIndex).toBe(2);
    expect(rec.offendingPage).toBe(2);
    expect(rec.discrepancyCents).not.toBe(0);
  });

  it("drops repeated header rows when stitching already-extracted page tables", () => {
    const doc: ExtractedDocument = {
      sourceName: "pages.json",
      tables: [
        {
          id: "p1",
          title: "Checking",
          documentType: "bank_statement",
          openingBalance: 100,
          headers: ["Date", "Description", "Debit", "Credit", "Balance"],
          rows: [
            {
              rowIndex: 0,
              cells: [
                { raw: "Date", value: "Date", type: "text" },
                { raw: "Description", value: "Description", type: "text" },
                { raw: "Debit", value: "Debit", type: "text" },
                { raw: "Credit", value: "Credit", type: "text" },
                { raw: "Balance", value: "Balance", type: "text" },
              ],
            },
            {
              rowIndex: 1,
              debit: 10,
              balance: 90,
              citation: { page: 1 },
              cells: [
                { raw: "2026-12-01", value: "2026-12-01", type: "date" },
                { raw: "Fee", value: "Fee", type: "text" },
                { raw: "10", value: 10, type: "number" },
                { raw: "", value: null, type: "empty" },
                { raw: "90", value: 90, type: "number" },
              ],
            },
          ],
        },
        {
          id: "p2",
          title: "Checking",
          documentType: "bank_statement",
          closingBalance: 140,
          headers: ["Date", "Description", "Debit", "Credit", "Balance"],
          rows: [
            {
              rowIndex: 0,
              cells: [
                { raw: "Date", value: "Date", type: "text" },
                { raw: "Description", value: "Description", type: "text" },
                { raw: "Debit", value: "Debit", type: "text" },
                { raw: "Credit", value: "Credit", type: "text" },
                { raw: "Balance", value: "Balance", type: "text" },
              ],
            },
            {
              rowIndex: 1,
              credit: 50,
              balance: 140,
              citation: { page: 2 },
              cells: [
                { raw: "2026-12-02", value: "2026-12-02", type: "date" },
                { raw: "Deposit", value: "Deposit", type: "text" },
                { raw: "", value: null, type: "empty" },
                { raw: "50", value: 50, type: "number" },
                { raw: "140", value: 140, type: "number" },
              ],
            },
          ],
        },
      ],
    };
    const stitched = stitchBankStatementDocument(doc);
    expect(stitched.tables[0]?.rows).toHaveLength(2);
    const prepared = prepareFinancialDocument(stitched);
    const rec = reconcileBankStatement(prepared.document);
    expect(rec.balanced).toBe(true);
  });
});
