import { describe, expect, it } from "vitest";
import {
  getUnsupportedInputHint,
  normalizeIsoDate,
  normalizeMoney,
  parseCsvTables,
  parseJsonDocument,
  verifyDocumentMath,
} from "../src/index.js";
import type { ExtractedDocument } from "../src/index.js";

describe("parser and normalizers", () => {
  it("normalizes accounting money strings", () => {
    expect(normalizeMoney("$1,234.56")).toBe(1234.56);
    expect(normalizeMoney("(450.00)")).toBe(-450);
    expect(normalizeMoney("-89.10")).toBe(-89.1);
    expect(normalizeMoney("€ 25.50")).toBe(25.5);
    expect(normalizeMoney("-")).toBeNull();
    expect(normalizeMoney("")).toBeNull();
    expect(normalizeMoney("not-money")).toBeNull();
    expect(normalizeMoney("125.50-")).toBe(-125.5);
    expect(normalizeMoney("125.50 DR")).toBe(-125.5);
    expect(normalizeMoney("125.50 CR")).toBe(125.5);
  });

  it("normalizes dates into ISO YYYY-MM-DD", () => {
    expect(normalizeIsoDate("2026-12-24")).toBe("2026-12-24");
    expect(normalizeIsoDate("12/24/2026")).toBe("2026-12-24");
    expect(normalizeIsoDate("1/5/26")).toBe("2026-01-05");
    expect(normalizeIsoDate("Dec 24, 2026")).toBe("2026-12-24");
    expect(normalizeIsoDate("2026-99-99")).toBeNull();
    expect(normalizeIsoDate("2026-02-31")).toBeNull();
    expect(normalizeIsoDate("2026-04-31")).toBeNull();
    expect(normalizeIsoDate("2025-02-29")).toBeNull();
    expect(normalizeIsoDate("2024-02-29")).toBe("2024-02-29");
    expect(normalizeIsoDate("13/45/2026")).toBeNull();
    expect(normalizeIsoDate("Foo 12, 2026")).toBeNull();
    expect(normalizeIsoDate("invalid")).toBeNull();
  });

  it("parses CSV and TSV with quoted commas and role detection", () => {
    const csv = [
      "Date,Description,Qty,Rate,Amount,Balance",
      '12/01/2026,"Acme, ""LLC""",2,$50.00,$100.00,$1100.00',
      "2026-12-02,Office Supplies,1,$25.00,($25.00),$1075.00",
    ].join("\r\n");
    const doc = parseCsvTables(csv, "statement.csv");
    expect(doc.tables).toHaveLength(1);
    expect(doc.tables[0]?.rows[0]?.date).toBe("2026-12-01");
    expect(doc.tables[0]?.rows[0]?.description).toBe('Acme, "LLC"');
    expect(doc.tables[0]?.rows[0]?.quantity).toBe(2);
    expect(doc.tables[0]?.rows[0]?.rate).toBe(50);
    expect(doc.tables[0]?.rows[1]?.amount).toBe(-25);

    const empty = parseCsvTables("   \n", "empty.csv");
    expect(empty.tables).toHaveLength(0);

    const quoted = parseCsvTables('Date,Description,Amount\n2026-12-01,"line1\nline2",10.00\n', "qnl.csv");
    expect(quoted.tables[0]?.rows).toHaveLength(1);
    expect(quoted.tables[0]?.rows[0]?.description).toBe("line1\nline2");
    expect(quoted.tables[0]?.rows[0]?.amount).toBe(10);

    expect(() => parseCsvTables('Date,Description,Amount\n2026-12-01,"unterminated,10.00\n', "bad.csv")).toThrow(/Unclosed/);
    expect(() => parseCsvTables("Date,Description,Amount,Balance\n2026-12-02,Cloud Hos\n", "trunc.csv")).toThrow(/truncated or ragged/);
  });

  it("parses JSON tables and sovereign-pdf-extract pages payloads, rejecting prototype keys", () => {
    const native = parseJsonDocument(
      JSON.stringify({ sourceName: "a.pdf", extractor: "sovereign-pdf-extract", pageCount: 2, tables: [] }),
      "fallback.json",
    );
    expect(native.sourceName).toBe("a.pdf");
    expect(native.pageCount).toBe(2);

    const pagesDoc = parseJsonDocument(
      JSON.stringify({ pages: [{ page: 1, text: "Date,Amount\n2026-12-01,50.00" }] }),
      "pages.json",
    );
    expect(pagesDoc.tables[0]?.rows[0]?.amount).toBe(50);

    expect(() => parseJsonDocument('{"__proto__":{"polluted":true},"tables":[]}', "bad.json")).toThrow(/prototype/);
    expect(() => parseJsonDocument("[]", "arr.json")).toThrow(/object/);
    expect(() => parseJsonDocument("{}", "empty.json")).toThrow(/tables/);
    expect(() => parseJsonDocument('{"tables":[{}]}', "shape.json")).toThrow(/headers and rows/);
    expect(() =>
      parseJsonDocument('{"tables":[{"id":"t1","title":"T","headers":["Amount"],"rows":[{"rowIndex":0}]}]}', "nocells.json"),
    ).toThrow(/cells array/);
    expect(() =>
      parseJsonDocument('{"tables":[{"id":"t1","title":"T","headers":["Amount"],"rows":[{"rowIndex":0,"amount":1e309,"cells":[]}]}]}', "inf.json"),
    ).toThrow(/finite/);
  });

  it("returns neutral sibling diagnostic cross-hints for unsupported extensions", () => {
    expect(getUnsupportedInputHint("statement.pdf")).toContain("sovereign-pdf-extract");
    expect(getUnsupportedInputHint(".docx")).toContain("sovereign-ooxml-text-extract");
    expect(getUnsupportedInputHint("legacy.xls")).toContain("sovereign-legacy-office-extract");
    expect(getUnsupportedInputHint("unknown.bin")).toContain("sovereign-file-intake");
  });
});

describe("financial math verifier", () => {
  it("scores 100/100 on a fully reconciled bank statement with debit/credit columns", () => {
    const doc: ExtractedDocument = {
      sourceName: "bank.json",
      tables: [
        {
          id: "stmt-1",
          title: "Checking Account",
          openingBalance: 1000,
          closingBalance: 1150,
          headers: ["Date", "Description", "Debit", "Credit", "Balance"],
          statedColumnTotals: { Debit: 50, Credit: 200 },
          rows: [
            {
              rowIndex: 0,
              debit: 50,
              balance: 950,
              confidence: 0.99,
              cells: [
                { raw: "2026-12-01", value: "2026-12-01", type: "date" },
                { raw: "Utilities", value: "Utilities", type: "text" },
                { raw: "50.00", value: 50, type: "number" },
                { raw: "", value: null, type: "empty" },
                { raw: "950.00", value: 950, type: "number" },
              ],
            },
            {
              rowIndex: 1,
              credit: 200,
              balance: 1150,
              confidence: 0.98,
              cells: [
                { raw: "2026-12-02", value: "2026-12-02", type: "date" },
                { raw: "Deposit", value: "Deposit", type: "text" },
                { raw: "", value: null, type: "empty" },
                { raw: "200.00", value: 200, type: "number" },
                { raw: "1150.00", value: 1150, type: "number" },
              ],
            },
          ],
        },
      ],
    };
    const res = verifyDocumentMath(doc);
    expect(res.passed).toBe(true);
    expect(res.fidelityScore).toBe(100);
    expect(res.flags).toHaveLength(0);
    expect(res.checkedBalances).toBe(3);
    expect(res.checkedTotals).toBe(2);
  });

  it("flags balance mismatch, closing balance mismatch, column total mismatch, line-item mismatch, and low confidence", () => {
    const doc: ExtractedDocument = {
      sourceName: "broken.json",
      tables: [
        {
          id: "inv-1",
          title: "Invoice",
          openingBalance: 100,
          closingBalance: 500,
          headers: ["Date", "Qty", "Rate", "Amount", "Balance"],
          statedColumnTotals: { Amount: 999, MissingCol: 10 },
          rows: [
            {
              rowIndex: 0,
              quantity: 3,
              rate: 20,
              amount: 70, // should be 60
              balance: 180, // should be 170
              confidence: 0.62,
              citation: { page: 1, bbox: { x: 10, y: 20, width: 100, height: 14 } },
              cells: [
                { raw: "2026-12-01", value: "2026-12-01", type: "date" },
                { raw: "3", value: 3, type: "number" },
                { raw: "20", value: 20, type: "number" },
                { raw: "70", value: 70, type: "number" },
                { raw: "180", value: 180, type: "number" },
              ],
            },
          ],
        },
      ],
    };
    const res = verifyDocumentMath(doc);
    expect(res.passed).toBe(false);
    const codes = new Set(res.flags.map((f) => f.code));
    expect(codes.has("LOW_CONFIDENCE")).toBe(true);
    expect(codes.has("LINE_ITEM_MISMATCH")).toBe(true);
    expect(codes.has("BALANCE_MISMATCH")).toBe(true);
    expect(codes.has("CLOSING_BALANCE_MISMATCH")).toBe(true);
    expect(codes.has("COLUMN_TOTAL_MISMATCH")).toBe(true);
    expect(res.fidelityScore).toBeLessThan(50);
  });
});
