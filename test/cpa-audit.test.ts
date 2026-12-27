import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import {
  convertFileInAirgap,
  normalizeIsoDate,
  normalizeMoney,
  parseBankStatementText,
  parseJsonDocument,
  parseMoneyToCents,
  parseTableOrStatement,
  parseTaxForm,
  reconcileBankStatement,
  runPipeline,
} from "../src/index.js";
import { findMoneyTokens } from "../src/moneyTokens.js";
import {
  createDateResolveState,
  extractStatementPeriod,
  firstYearInText,
  matchDatePrefix,
  resolveBankDate,
  textHasBankDate,
} from "../src/bankDates.js";
import { isPendingOrMemoRow, isPendingOrMemoText } from "../src/bankPending.js";
import { duplicateWarnings, findDuplicateTransactions } from "../src/bankDuplicates.js";
import { applyReconciliationGate, assertReconciliationAllowsEmit, reconciliationFailed } from "../src/reconcileGate.js";
import { parse1099B } from "../src/tax1099b.js";
import { runCli } from "../src/cli.js";
import type { CliIo } from "../src/index.js";

const YEARLESS = [
  "FIRST NATIONAL BANK",
  "Statement Period: 12/01/2025 - 01/31/2026",
  "Opening Balance: $1,000.00",
  "Date  Description  Debit  Credit  Balance",
  "12/31  Utilities  50.00    950.00",
  "01/02  Payroll    200.00  1,150.00",
  "Closing Balance: $1,150.00",
].join("\n");

function makeIo(): { io: CliIo; getOut: () => string; getErr: () => string } {
  let out = "";
  let err = "";
  return {
    io: {
      stdout: (s: string) => { out += s; },
      stderr: (s: string) => { err += s; },
      isTty: false,
      isCi: true,
    },
    getOut: () => out,
    getErr: () => err,
  };
}

describe("P0 year-less MM/DD Dec-Jan intake", () => {
  it("parses year-less rows and infers 2025/2026 from the statement period", () => {
    const period = extractStatementPeriod(YEARLESS);
    expect(period).toEqual({ startYear: 2025, startMonth: 12, endYear: 2026, endMonth: 1 });
    const matched = matchDatePrefix("12/31  Utilities  50.00  950.00");
    expect(matched?.year).toBeNull();
    const state = createDateResolveState(YEARLESS);
    if (matched === null) throw new Error("expected year-less date");
    expect(resolveBankDate(matched, state)).toBe("2025-12-31");
    const jan = matchDatePrefix("01/02 Payroll");
    if (jan === null) throw new Error("expected January date");
    expect(resolveBankDate(jan, state)).toBe("2026-01-02");

    const doc = parseBankStatementText(YEARLESS, "yearless.txt");
    if (doc === null) throw new Error("expected parsed year-less statement");
    expect(doc.tables[0]?.rows.map((r) => r.date)).toEqual(["2025-12-31", "2026-01-02"]);
    expect(reconcileBankStatement(doc).balanced).toBe(true);

    const pages = parseJsonDocument(JSON.stringify({ pages: [{ page: 1, text: YEARLESS }] }), "stmt.json");
    expect(pages.tables[0]?.rows).toHaveLength(2);
    expect(pages.tables[0]?.rows[1]?.date).toBe("2026-01-02");

    const dump = parseTableOrStatement(YEARLESS, "stmt.csv", ",");
    expect(dump.tables[0]?.rows[0]?.date).toBe("2025-12-31");
  });

  it("infers a January rollover from row order when the period is absent", () => {
    const text = [
      "Opening Balance: 100.00",
      "Date Description Amount Balance",
      "12/15/2025 Fee -10.00 90.00",
      "01/03 Fee -5.00 85.00",
      "Closing Balance: 85.00",
    ].join("\n");
    const doc = parseBankStatementText(text, "roll.txt");
    expect(doc?.tables[0]?.rows.map((r) => r.date)).toEqual(["2025-12-15", "2026-01-03"]);
  });
});

describe("P0 trailing signs and PENDING exclusion", () => {
  it("parses trailing minus, DR/CR, and parentheses as signed cents", () => {
    expect(parseMoneyToCents("125.50-")).toBe(-12550);
    expect(parseMoneyToCents("(125.50)")).toBe(-12550);
    expect(parseMoneyToCents("125.50 DR")).toBe(-12550);
    expect(parseMoneyToCents("125.50 CR")).toBe(12550);
    expect(normalizeMoney("125.50-")).toBe(-125.5);
    expect(findMoneyTokens("Fee 125.50- 874.50")).toEqual(["125.50-", "874.50"]);
    expect(findMoneyTokens("Fee 125.50 DR 874.50 CR")).toEqual(["125.50 DR", "874.50 CR"]);
  });

  it("excludes PENDING rows so posted beginning + posted net equals posted ending", () => {
    const text = [
      "Opening Balance: 100.00",
      "Date Description Debit Credit Balance",
      "2026-12-01 Fee 10.00 90.00",
      "2026-12-02 PENDING Hold 5.00 85.00",
      "2026-12-03 MEMO note 1.00 84.00",
      "Closing Balance: 90.00",
    ].join("\n");
    const doc = parseBankStatementText(text, "pending.txt");
    if (doc === null) throw new Error("expected pending statement");
    expect(doc.tables[0]?.rows).toHaveLength(3);
    expect(doc.tables[0]?.rows[1]?.pending).toBe(true);
    const pendingRow = doc.tables[0]?.rows[1];
    if (pendingRow === undefined) throw new Error("expected pending row");
    expect(isPendingOrMemoRow(pendingRow)).toBe(true);
    const rec = reconcileBankStatement(doc);
    expect(rec.balanced).toBe(true);
    expect(rec.period?.debitsCents).toBe(1000);
    expect(rec.period?.computedClosingCents).toBe(9000);
    expect(rec.warnings?.some((w) => w.includes("PENDING"))).toBe(true);
  });
});

describe("P0 tax form completeness", () => {
  it("flags W-2 wage-base overflow, captures Box 12 codes, and preserves masked TINs", () => {
    const w2 = [
      "Form W-2 Wage and Tax Statement 2026",
      "Employer EIN: **-***6789",
      "Employee SSN: ***-**-6789",
      "Box 1 Wages, tips, other compensation: 190,000.00",
      "Box 3 Social security wages: 184,500.01",
      "Box 7 Social security tips: 0.00",
      "Box 12a D 1,000.00",
      "Box 12b DD 250.00",
    ].join("\n");
    const form = parseTaxForm(w2);
    expect(form?.recipientTin?.masked).toBe("***-**-6789");
    expect(form?.payerTin?.masked).toBe("**-***6789");
    expect(form?.boxes.find((b) => b.box === "12a")?.text).toBe("D");
    expect(form?.boxes.find((b) => b.box === "12b")?.text).toBe("DD");
    expect(form?.flags?.some((f) => f.code === "SS_WAGE_BASE_EXCEEDED")).toBe(true);
  });

  it("flags 1099-DIV qualified dividends above ordinary dividends", () => {
    const form = parseTaxForm("Form 1099-DIV\nBox 1a Total ordinary dividends: 10.00\nBox 1b Qualified dividends: 20.00");
    expect(form?.flags?.some((f) => f.code === "QUALIFIED_DIVIDEND_EXCEEDS_ORDINARY")).toBe(true);
  });

  it("parses Form 1099-B proceeds, basis, wash sale, and term", () => {
    const form = parseTaxForm([
      "Form 1099-B 2026",
      "Payer TIN: **-***1111",
      "Recipient SSN: ***-**-2222",
      "Box 1a Description of property: 10 sh XYZ",
      "Box 1d Proceeds: 1,000.00",
      "Box 1e Cost or other basis: 800.00",
      "Box 1g Wash sale loss disallowed: 25.00",
      "Short-term",
    ].join("\n"));
    expect(form?.kind).toBe("1099-b");
    expect(form?.boxes.find((b) => b.box === "1d")?.amountCents).toBe(100000);
    expect(form?.boxes.find((b) => b.box === "1e")?.amountCents).toBe(80000);
    expect(form?.boxes.find((b) => b.box === "1g")?.amountCents).toBe(2500);
    expect(form?.boxes.find((b) => b.box === "2")?.text).toBe("short-term");
    expect(form?.lots?.[0]?.term).toBe("short-term");
    expect(form?.recipientTin?.masked).toBe("***-**-2222");
  });

  it("parses Schedule K-1 boxes 1-20", () => {
    const lines = ["Schedule K-1 (Form 1065) 2026"];
    for (let box = 1; box <= 20; box += 1) {
      lines.push(`Box ${String(box)} Amount: ${String(box)}.00`);
    }
    const form = parseTaxForm(lines.join("\n"));
    const boxes = new Set(form?.boxes.map((b) => b.box.replace(/[a-z]$/, "")));
    for (let box = 1; box <= 20; box += 1) {
      expect(boxes.has(String(box))).toBe(true);
    }
  });
});

describe("P1 normalizer calendar and fail-closed reconciliation", () => {
  it("rejects impossible calendar dates", () => {
    expect(normalizeIsoDate("2026-02-31")).toBeNull();
    expect(normalizeIsoDate("2026-04-31")).toBeNull();
    expect(normalizeIsoDate("2025-02-29")).toBeNull();
    expect(normalizeIsoDate("2024-02-29")).toBe("2024-02-29");
  });

  it("detects duplicate posted transactions", () => {
    const dups = findDuplicateTransactions([
      { rowIndex: 0, date: "2026-12-01", description: "Coffee Shop", amount: -4.5, cells: [] },
      { rowIndex: 1, date: "2026-12-01", description: "coffee  shop", amount: -4.5, cells: [] },
    ]);
    expect(dups).toHaveLength(1);
    expect(dups[0]?.rowIndexes).toEqual([0, 1]);
  });

  it("fails closed on reconciliation mismatch unless overridden", async () => {
    const broken = [
      "Opening Balance: 100.00",
      "Date Description Debit Credit Balance",
      "2026-12-01 Fee 10.00 80.00",
      "Closing Balance: 80.00",
    ].join("\n");
    const doc = parseBankStatementText(broken, "broken.txt");
    if (doc === null) throw new Error("expected broken statement");
    const pipe = await runPipeline(doc);
    expect(pipe.verification.flags.some((f) => f.code === "RECONCILIATION_MISMATCH")).toBe(true);
    expect(pipe.verification.passed).toBe(false);

    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "spx-recon-"));
    const intake = path.join(tmp, "in");
    const output = path.join(tmp, "out");
    await Promise.all([fs.mkdir(intake), fs.mkdir(output)]);
    try {
      await fs.writeFile(path.join(intake, "broken.csv"), broken);
      await expect(convertFileInAirgap("broken.csv", { airgap: { intakeDir: intake, outputDir: output } }))
        .rejects.toThrow(/RECONCILIATION_MISMATCH/);
      expect(await fs.readdir(output)).toEqual([]);

      const allowed = await convertFileInAirgap("broken.csv", {
        airgap: { intakeDir: intake, outputDir: output },
        allowReconciliationMismatch: true,
      });
      expect(allowed.outputPath).toBeDefined();

      const cli = makeIo();
      const failed = await runCli(["convert", "broken.csv", "--intake-dir", intake, "--output-dir", output], cli.io);
      expect(failed.exitCode).toBe(1);
      expect(cli.getErr()).toContain("RECONCILIATION_MISMATCH");

      const verifyIo = makeIo();
      const verified = await runCli(["verify", path.join(intake, "broken.csv")], verifyIo.io);
      expect(verified.exitCode).toBe(1);

      const overrideIo = makeIo();
      const overridden = await runCli([
        "verify", path.join(intake, "broken.csv"), "--allow-reconciliation-mismatch", "--json",
      ], overrideIo.io);
      expect(overridden.exitCode).toBe(0);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });
});

describe("coverage for date, tax, intake, and gate branches", () => {
  it("covers named periods, ISO dates, invalid tokens, and same-year inference", () => {
    expect(textHasBankDate("no dates here")).toBe(false);
    expect(textHasBankDate("paid 2026-12-01")).toBe(true);
    expect(matchDatePrefix("2026-12-01 ACH")).toMatchObject({ year: 2026, month: 12, day: 1 });
    expect(matchDatePrefix("12/31/25 ACH")).toMatchObject({ year: 2025 });
    expect(matchDatePrefix("December 1, 2025")).toMatchObject({ year: 2025, month: 12 });
    expect(matchDatePrefix("13/40")).toBeNull();
    expect(matchDatePrefix("99/99/2026")).toBeNull();
    expect(matchDatePrefix("Febtember 1, 2026")).toBeNull();
    expect(extractStatementPeriod("Statement Period: December 1, 2025 through January 31, 2026")?.endYear).toBe(2026);
    expect(extractStatementPeriod("Period: 03/01/2026 - 03/31/2026")?.startYear).toBe(2026);
    expect(extractStatementPeriod("Period: 12/01")).toBeNull();
    expect(extractStatementPeriod("no period")).toBeNull();
    expect(firstYearInText("hello")).toBeNull();
    expect(firstYearInText("12026-01-02")).toBeNull();

    const sameYear = createDateResolveState("Period: 03/01/2026 - 03/31/2026");
    const mar = matchDatePrefix("03/15 coffee");
    if (mar === null) throw new Error("expected March date");
    expect(resolveBankDate(mar, sameYear)).toBe("2026-03-15");

    const bare = createDateResolveState("Opening Balance: 1.00\nDate Amount Balance");
    const orphan = matchDatePrefix("12/31 fee");
    if (orphan === null) throw new Error("expected orphan date");
    expect(resolveBankDate(orphan, bare)).toBeNull();
    expect(resolveBankDate({ raw: "02/31", month: 2, day: 31, year: null }, {
      period: { startYear: 2026, startMonth: 1, endYear: 2026, endMonth: 3 },
      fallbackYear: 2026,
      prevMonth: null,
      prevYear: null,
    })).toBeNull();
  });

  it("covers 1099-B long-term and sparse forms, Box 12 code variants, and wage-base skips", () => {
    const longTerm = parseTaxForm("Form 1099-B\nBox 1d Proceeds: 10.00\nLong term");
    expect(longTerm?.boxes.find((b) => b.box === "2")?.text).toBe("long-term");
    const sparse = parse1099B("Form 1099-B proceeds only");
    expect(sparse.taxYear).toBeUndefined();
    expect(sparse.payerName).toBeUndefined();
    const noTerm = parseTaxForm("Form 1099-B\nBox 1d Proceeds: 10.00");
    expect(noTerm?.boxes.some((b) => b.box === "2")).toBe(false);

    const codes = parseTaxForm([
      "Form W-2 Wage and Tax Statement",
      "Box 12a Code D 10.00",
      "Box 12b 25.00",
      "Box 12c XYZ 1.00",
      "Box 12d: W 3.00",
    ].join("\n"));
    expect(codes?.boxes.find((b) => b.box === "12a")?.text).toBe("D");
    expect(codes?.boxes.find((b) => b.box === "12b")?.text).toBeUndefined();
    expect(codes?.flags).toBeUndefined();

    const unknownYear = parseTaxForm("Form W-2 Wage and Tax Statement 2010\nBox 3 Social security wages: 999,999.00");
    expect(unknownYear?.flags).toBeUndefined();
    const underCap = parseTaxForm("Form W-2 Wage and Tax Statement 2026\nBox 3 Social security wages: 100.00");
    expect(underCap?.flags).toBeUndefined();
    const okDiv = parseTaxForm("Form 1099-DIV\nBox 1a Total ordinary dividends: 20.00\nBox 1b Qualified dividends: 10.00");
    expect(okDiv?.flags).toBeUndefined();
  });

  it("covers intake fallbacks, money-token edges, pending words, and gate helpers", async () => {
    expect(parseMoneyToCents("DR")).toBeNull();
    expect(parseMoneyToCents("125.50ADR")).toBeNull();
    expect(findMoneyTokens("125.50 DRX 10.00")).toEqual(["125.50", "10.00"]);
    expect(isPendingOrMemoText("unpendingish")).toBe(false);
    expect(isPendingOrMemoText("pre-pending")).toBe(true);

    const csv = parseTableOrStatement("Date,Description,Amount\n2026-12-01,Fee,1.00\n", "ok.csv", ",");
    expect(csv.tables[0]?.rows).toHaveLength(1);
    const leadingBlank = parseTableOrStatement(`\n\n${YEARLESS}`, "blank.txt", ",");
    expect(leadingBlank.tables[0]?.rows).toHaveLength(2);
    expect(() => parseTableOrStatement("\n\n", "empty.csv", ",")).not.toThrow();
    expect(() => parseTableOrStatement("Date,Description,Amount,Balance\n12/01/2026,Fee\n", "ragged.csv", ",")).toThrow(/ragged/);

    const recBalanced = reconcileBankStatement({
      sourceName: "x",
      tables: [{
        id: "stmt",
        title: "S",
        documentType: "bank_statement",
        openingBalance: 10,
        closingBalance: 10,
        headers: ["Date", "Description", "Amount", "Balance"],
        rows: [],
      }],
    });
    expect(reconciliationFailed(recBalanced)).toBe(false);
    assertReconciliationAllowsEmit(recBalanced, false);
    const gated = applyReconciliationGate({
      fidelityScore: 100, passed: true, flags: [], checkedRows: 0, checkedBalances: 0, checkedTotals: 0, checkedLineItems: 0,
    }, { balanced: false, discrepancyCents: 5, status: "discrepancy", period: null, rowChecks: [] });
    expect(gated.flags.some((f) => f.code === "RECONCILIATION_MISMATCH")).toBe(true);

    const dups = findDuplicateTransactions([
      { rowIndex: 0, date: "2026-12-01", amount: -1, cells: [] },
      { rowIndex: 1, date: "2026-12-01", amount: -1, cells: [] },
      { rowIndex: 2, pending: true, date: "2026-12-01", amount: -1, cells: [] },
      { rowIndex: 3, description: "no-date", amount: -1, cells: [] },
    ]);
    expect(duplicateWarnings(dups)[0]).toContain("no description");

    const dupStmt = parseBankStatementText([
      "Opening Balance: 100.00",
      "Date Description Amount Balance",
      "2026-12-01 Coffee -4.50 95.50",
      "2026-12-01 Coffee -4.50 91.00",
      "Closing Balance: 91.00",
    ].join("\n"), "dup.txt");
    if (dupStmt === null) throw new Error("expected duplicate statement");
    const dupRec = reconcileBankStatement(dupStmt);
    expect(dupRec.duplicates?.length).toBe(1);
    const pipe = await runPipeline(dupStmt);
    expect(pipe.verification.flags.some((f) => f.code === "DUPLICATE_TRANSACTION")).toBe(true);

    const signed = parseBankStatementText([
      "Opening Balance: 100.00",
      "Date Description Amount Balance",
      "2026-12-01 Fee 10.00- 90.00",
      "2026-12-02 Pay 5.00 CR 95.00",
      "Closing Balance: 95.00",
    ].join("\n"), "signs.txt");
    expect(signed?.tables[0]?.rows[0]?.amount).toBe(-10);

    const paged = parseBankStatementText([
      "Opening Balance: 10.00",
      "Date Description Amount Balance",
      "2026-12-01 Fee -1.00 9.00",
      "Page 2 details",
      "Closing Balance: 9.00",
    ].join("\n"), "page.txt");
    expect(paged?.pageCount).toBe(2);
  });
});
