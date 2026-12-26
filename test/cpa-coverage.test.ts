import { describe, expect, it } from "vitest";
import {
  addCents,
  centsToDollars,
  formatCents,
  isSafeCents,
  looksLikeBankStatementText,
  numberToCents,
  parseBankStatementText,
  parseJsonDocument,
  parseMoneyToCents,
  parseTaxForm,
  prepareFinancialDocument,
  reconcileBankStatement,
  reconcileBankStatementTable,
  runPipeline,
  stitchBankStatementDocument,
  subCents,
} from "../src/index.js";
import { detectBankColumnRole, isFooterRow, matchClosingBalance, matchOpeningBalance, splitHeaderLine } from "../src/bankHeaders.js";
import { findMoneyTokens } from "../src/moneyTokens.js";
import { extractCheckbox } from "../src/taxBoxes.js";
import { detectTaxFormKind, extractLabeledName } from "../src/taxDetect.js";
import { findMaskedEin, findMaskedSsn, isValidEin, isValidSsn, maskEinValue, maskSsnValue } from "../src/tinMask.js";
import { parse1099 } from "../src/tax1099.js";
import { joinPageTexts, specializeEmptyTables } from "../src/pageIntake.js";
import { emitXlsxWorkbook } from "../src/xlsxWriter.js";
import { verifyDocumentMath } from "../src/verifier.js";
import type { ExtractedDocument, ExtractedTable } from "../src/index.js";

describe("CPA coverage for cents, statements, and tax forms", () => {
  it("covers remaining integer-cent helpers and rounding edges", () => {
    expect(isSafeCents(12)).toBe(true);
    expect(isSafeCents(1.5)).toBe(false);
    expect(parseMoneyToCents("-")).toBeNull();
    expect(parseMoneyToCents("--")).toBeNull();
    expect(parseMoneyToCents("12")).toBe(1200);
    expect(parseMoneyToCents("+3.1")).toBe(310);
    expect(parseMoneyToCents("1.235")).toBe(124);
    expect(parseMoneyToCents("1.999")).toBe(200);
    expect(parseMoneyToCents("abc")).toBeNull();
    expect(parseMoneyToCents("99999999999999999999.00")).toBeNull();
    expect(numberToCents(Number.NaN)).toBeNull();
    expect(numberToCents(1.2)).toBe(120);
    expect(centsToDollars(-199)).toBe(-1.99);
    expect(() => centsToDollars(1.2)).toThrow(RangeError);
    expect(addCents(2, 3)).toBe(5);
    expect(() => addCents(Number.MAX_SAFE_INTEGER, 1)).toThrow(RangeError);
    expect(subCents(5, 2)).toBe(3);
    expect(formatCents(123456)).toBe("1,234.56");
    expect(formatCents(-50)).toBe("-0.50");
  });

  it("covers bank header helpers, amount-column text, and incomplete reconciliation", () => {
    expect(detectBankColumnRole("Memo")).toBe("description");
    expect(detectBankColumnRole("Payee")).toBe("description");
    expect(detectBankColumnRole("Withdrawal")).toBe("debit");
    expect(detectBankColumnRole("Deposit")).toBe("credit");
    expect(detectBankColumnRole("Notes")).toBe("other");
    expect(matchOpeningBalance("nope")).toBeNull();
    expect(matchOpeningBalance("Account opening balance: 10.00")).toBe("10.00");
    expect(matchOpeningBalance("beginning balance  50.00")).toBe("50.00");
    expect(matchOpeningBalance(`opening balance\t${"\t\t".repeat(32)}`)).toBeNull();
    expect(matchClosingBalance("Ending Balance: 10.00")).toBe("10.00");
    expect(matchClosingBalance(`ending balance\t${"\t\t".repeat(32)}`)).toBeNull();
    expect(findMoneyTokens(`12/01/2026 ACH 200.00 1,200.00 ${"9".repeat(64)}`)).toEqual(["200.00", "1,200.00"]);
    expect(findMoneyTokens("1234,567.89 (450.00) -$19.99")).toEqual(["234,567.89", "(450.00)", "-$19.99"]);
    expect(splitHeaderLine("Date,Amount,Balance")).toEqual(["Date", "Amount", "Balance"]);
    expect(splitHeaderLine("Date\tAmount\tBalance")).toEqual(["Date", "Amount", "Balance"]);
    expect(isFooterRow({ rowIndex: 0, cells: [{ raw: "", value: null, type: "empty" }] })).toBe(true);

    const amountText = [
      "Opening Balance: 100.00",
      "Date Description Amount Balance",
      "2026-12-01 Coffee -4.50 95.50",
      "Closing Balance: 95.50",
    ].join("\n");
    const parsed = parseBankStatementText(amountText, "amt.txt");
    expect(parsed?.tables[0]?.rows[0]?.amount).toBe(-4.5);
    if (parsed === null) throw new Error("expected amount-column statement");
    expect(reconcileBankStatement(parsed).balanced).toBe(true);

    expect(looksLikeBankStatementText("hello")).toBe(false);
    expect(parseBankStatementText("hello", "x.txt")).toBeNull();
    expect(parseBankStatementText("Date Debit Credit Balance\nno rows here", "empty.txt")).toBeNull();

    const noOpen: ExtractedTable = {
      id: "b",
      title: "B",
      documentType: "bank_statement",
      headers: ["Date", "Description", "Amount", "Balance"],
      rows: [{ rowIndex: 0, description: "x", cells: [] }],
    };
    expect(reconcileBankStatementTable(noOpen).status).toBe("incomplete");
    expect(reconcileBankStatement({ sourceName: "g", tables: [] }).status).toBe("not_applicable");
    expect(centsToDollars(-25)).toBe(-0.25);

    const inferred: ExtractedDocument = {
      sourceName: "inf.json",
      tables: [{
        id: "stmt",
        title: "Stmt",
        documentType: "bank_statement",
        headers: ["Date", "Description", "Debit", "Credit", "Balance"],
        rows: [{
          rowIndex: 0,
          credit: 10,
          balance: 110,
          cells: [],
        }],
      }],
    };
    expect(reconcileBankStatement(inferred).period?.openingCents).toBe(10000);
  });

  it("covers tax detection fallbacks, TIN misses, checkboxes, and sparse forms", async () => {
    expect(detectTaxFormKind("Schedule K-1 for 1120-S partner")).toBe("k1-1120s");
    expect(detectTaxFormKind("Schedule K-1 Form 1065")).toBe("k1-1065");
    expect(detectTaxFormKind("Schedule K-1 only")).toBeNull();
    expect(extractLabeledName("no labels", ["employer name"])).toBeUndefined();
    expect(maskSsnValue("123")).toBeNull();
    expect(maskEinValue("12")).toBeNull();
    expect(findMaskedSsn("nothing")).toBeUndefined();
    expect(findMaskedEin("nothing")).toBeUndefined();
    expect(extractCheckbox("Statutory employee: no", "statutory employee")).toBe("no");
    expect(extractCheckbox("Statutory employee listed", "statutory employee")).toBe("Statutory employee listed");
    expect(extractCheckbox("none", "statutory employee")).toBeUndefined();

    const sparse = parseTaxForm("Form W-2 Wage and Tax Statement\nStatutory employee: no\nThird-party sick pay: yes");
    expect(sparse?.kind).toBe("w2");
    expect(sparse?.taxYear).toBeUndefined();
    expect(sparse?.boxes.some((b) => b.box === "13a")).toBe(true);

    const k1 = parseTaxForm("Schedule K-1 (Form 1065)\nBox 1 Ordinary business income (loss): 1.00");
    expect(k1?.payerName).toBeUndefined();

    const emptyPages = parseJsonDocument(JSON.stringify({
      pages: [{ text: "Form 1099-NEC\nBox 1 Nonemployee compensation: 9.00" }],
    }), "nec.json");
    expect(emptyPages.tables[0]?.id).toContain("1099-nec");

    const rawOnly = parseJsonDocument(JSON.stringify({
      sourceName: "w2.json",
      tables: [],
      rawText: "Form W-2 Wage and Tax Statement\nBox 1 Wages, tips, other compensation: 1.00",
    }), "w2.json");
    expect(rawOnly.tables[0]?.rows.length).toBeGreaterThan(0);

    const generic = prepareFinancialDocument({
      sourceName: "plain.csv",
      tables: [{ id: "t", title: "T", headers: ["Desc"], rows: [{ rowIndex: 0, cells: [{ raw: "a", value: "a", type: "text" }] }] }],
    });
    expect(generic.taxForm).toBeNull();

    const fromText = prepareFinancialDocument({
      sourceName: "stmt.txt",
      tables: [],
      rawText: "Opening Balance: 1.00\nDate Debit Credit Balance\n2026-12-01 Pay 1.00 0.00\nClosing Balance: 0.00",
    });
    expect(fromText.document.tables[0]?.documentType).toBe("bank_statement");

    const stitched = stitchBankStatementDocument({
      sourceName: "mix.json",
      tables: [
        { id: "inv", title: "Inv", headers: ["Qty", "Amount"], rows: [] },
      ],
    });
    expect(stitched.tables).toHaveLength(1);

    const pipe = await runPipeline({
      sourceName: "sparse-w2.json",
      tables: [],
      rawText: "Form W-2 Wage and Tax Statement\nBox 1 Wages, tips, other compensation: 2.00",
    });
    const wb = emitXlsxWorkbook(pipe.document, pipe.verification, pipe.audit, {
      reconciliation: { balanced: true, discrepancyCents: 0, status: "not_applicable", period: null, rowChecks: [] },
      taxForm: { kind: "w2", boxes: [{ box: "14", label: "Other", text: "note" }] },
    });
    expect(wb.sheetNames).toContain("Tax Form");
  });

  it("covers remaining TIN, 1099, page-intake, and reconcile branches", () => {
    expect(isValidSsn("123")).toBe(false);
    expect(isValidSsn("900-12-3456")).toBe(false);
    expect(isValidSsn("123-00-6789")).toBe(false);
    expect(isValidSsn("123-45-0000")).toBe(false);
    expect(isValidEin("123")).toBe(false);
    expect(isValidEin("00-1234567")).toBe(false);

    const bare = parse1099("Form 1099-MISC rents only", "1099-misc");
    expect(bare.taxYear).toBeUndefined();
    expect(bare.payerTin).toBeUndefined();
    const unknown = parse1099("no boxes", "w2");
    expect(unknown.boxes).toEqual([]);

    expect(joinPageTexts([null, { nope: 1 }, { text: "A" }])).toBe("A");
    const unspecial = specializeEmptyTables({ sourceName: "x", tables: [], rawText: "plain text" });
    expect(unspecial.rawText).toBe("plain text");
    const kept = specializeEmptyTables({
      sourceName: "y",
      tables: [{ id: "t", title: "T", headers: ["A"], rows: [{ rowIndex: 0, cells: [] }] }],
    });
    expect(kept.tables[0]?.rows).toHaveLength(1);

    const threeCol = parseBankStatementText([
      "Date Description Debit Credit Balance",
      "2026-12-01 Both 1.00 2.00 101.00",
      "continued",
      "2026-12-02 Next 1.00 0.00 100.00",
    ].join("\n"), "three.txt");
    expect(threeCol?.tables[0]?.rows.length).toBeGreaterThan(0);
    expect(() => parseBankStatementText([
      "Date Description Debit Credit Balance",
      "2026-12-01 Both 1.00 2.00 101.00",
      "13/40/2026 BadDate 1.00 100.00",
    ].join("\n"), "baddate.txt")).toThrow(/INVALID_CALENDAR_DATE/);

    const noPrior = parseBankStatementText([
      "Date Description Debit Credit Balance",
      "2026-12-01 Mystery 5.00 50.00",
    ].join("\n"), "noprior.txt");
    expect(noPrior?.tables[0]?.rows[0]?.debit ?? noPrior?.tables[0]?.rows[0]?.credit).toBeDefined();

    const noBalanceCol: ExtractedTable = {
      id: "stmt",
      title: "Stmt",
      documentType: "bank_statement",
      openingBalance: 100,
      headers: ["Date", "Description", "Amount", "Balance"],
      rows: [
        { rowIndex: 0, amount: 10, cells: [] },
        { rowIndex: 1, description: "skip", cells: [] },
      ],
    };
    const rec = reconcileBankStatementTable(noBalanceCol);
    expect(rec.rowChecks[0]?.statedCents).toBeUndefined();

    const rowBreak: ExtractedTable = {
      id: "stmt2",
      title: "Stmt",
      documentType: "bank_statement",
      openingBalance: 100,
      closingBalance: 90,
      headers: ["Date", "Description", "Debit", "Credit", "Balance"],
      rows: [{ rowIndex: 0, debit: 10, balance: 80, citation: { page: 1 }, cells: [] }],
    };
    const broken = reconcileBankStatementTable(rowBreak);
    expect(broken.offendingRowIndex).toBe(0);
    expect(broken.discrepancyCents).not.toBe(0);

    const prepared = prepareFinancialDocument({
      sourceName: "p.txt",
      pageCount: 2,
      extractor: "sovereign-pdf-extract",
      tables: [],
      rawText: "Form W-2 Wage and Tax Statement 2026\nBox 1 Wages, tips, other compensation: 3.00",
    });
    expect(prepared.document.pageCount).toBe(2);

    const bankPrep = prepareFinancialDocument({
      sourceName: "b.txt",
      pageCount: 1,
      extractor: "csv-parser",
      tables: [],
      rawText: "Date Amount Balance\n2026-12-01 1.00 1.00",
    });
    expect(bankPrep.document.extractor).toBe("csv-parser");
  });

  it("computes running balances when rows omit a stated balance column", () => {
    const computed = verifyDocumentMath({
      sourceName: "computed.json",
      tables: [{
        id: "stmt",
        title: "Stmt",
        openingBalance: 100,
        closingBalance: 95,
        headers: ["Date", "Description", "Debit", "Credit"],
        rows: [
          { rowIndex: 0, debit: 10, cells: [] },
          { rowIndex: 1, credit: 5, cells: [] },
          { rowIndex: 2, description: "memo-only", cells: [] },
        ],
      }],
    });
    expect(computed.passed).toBe(true);
    expect(computed.checkedBalances).toBe(1);

    const noOpen = verifyDocumentMath({
      sourceName: "no-open.json",
      tables: [{
        id: "stmt2",
        title: "Stmt",
        headers: ["Date", "Amount"],
        rows: [{ rowIndex: 0, amount: 4, cells: [] }],
      }],
    });
    expect(noOpen.passed).toBe(true);
  });
});
