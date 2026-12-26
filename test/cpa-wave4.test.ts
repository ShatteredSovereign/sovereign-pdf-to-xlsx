import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import {
  convertFileInAirgap,
  parseBankStatementText,
  parseCsvTables,
  parseJsonDocument,
  parseTaxForm,
  reconcileBankStatementTable,
  runPipeline,
} from "../src/index.js";
import {
  assertDocumentCalendarDates,
  assertPossibleCalendarDate,
  documentHasImpossibleDate,
  isImpossibleCalendarDate,
  looksLikeCalendarDate,
} from "../src/calendarDates.js";
import { expectedMedicareTaxCents, ssTaxCapCents } from "../src/taxFlags.js";
import { parse1099BLots, parse1099BSummary } from "../src/tax1099bLots.js";
import {
  applyReconciliationGate,
  assertReconciliationAllowsEmit,
  reconciliationFailed,
  RECONCILIATION_INCOMPLETE,
} from "../src/reconcileGate.js";
import { runCli } from "../src/cli.js";
import type { CliIo } from "../src/index.js";

const MULTI_LOT_TIED = [
  "Form 1099-B Proceeds From Broker 2026",
  "Payer name: Broker Co",
  "Payer TIN: **-***1111",
  "Recipient name: Jane Doe",
  "Recipient SSN: ***-**-2222",
  "Short-term covered",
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
  "Total proceeds: 1,500.00",
  "Total cost or other basis: 1,250.00",
  "Total gain or loss: 275.00",
].join("\n");

function makeIo(): { io: CliIo; getErr: () => string } {
  let err = "";
  return {
    io: {
      stdout: () => undefined,
      stderr: (s: string) => { err += s; },
      isTty: false,
      isCi: true,
    },
    getErr: () => err,
  };
}

describe("P0 W-2 Box 4 SS tax cap and Box 6 Medicare", () => {
  it("computes TY2025 and TY2026 statutory Box 4 caps", () => {
    expect(ssTaxCapCents(17_610_000)).toBe(1_091_820);
    expect(ssTaxCapCents(18_450_000)).toBe(1_143_900);
  });

  it("raises a high-severity flag when TY2025 Box 4 is $11,500.00", () => {
    const form = parseTaxForm([
      "Form W-2 Wage and Tax Statement 2025",
      "Box 3 Social security wages: 176,100.00",
      "Box 4 Social security tax withheld: 11,500.00",
      "Box 5 Medicare wages and tips: 176,100.00",
      "Box 6 Medicare tax withheld: 2,553.45",
    ].join("\n"));
    const flag = form?.flags?.find((f) => f.code === "SS_TAX_EXCEEDS_CAP");
    expect(flag).toBeDefined();
    expect(flag?.severity).toBe("error");
    expect(flag?.message).toContain("1150000");
  });

  it("does not flag Box 4 at the TY2026 statutory cap", () => {
    const form = parseTaxForm([
      "Form W-2 Wage and Tax Statement 2026",
      "Box 3 Social security wages: 184,500.00",
      "Box 4 Social security tax withheld: 11,439.00",
      "Box 5 Medicare wages and tips: 184,500.00",
      "Box 6 Medicare tax withheld: 2,675.25",
    ].join("\n"));
    expect(form?.boxes.find((b) => b.box === "4")?.amountCents).toBe(1_143_900);
    expect(form?.flags?.some((f) => f.code === "SS_TAX_EXCEEDS_CAP") ?? false).toBe(false);
  });

  it("flags material Box 6 Medicare discrepancies including Additional Medicare Tax", () => {
    expect(expectedMedicareTaxCents(5_000_000)).toBe(72_500);
    expect(expectedMedicareTaxCents(25_000_000)).toBe(407_500);
    const mismatch = parseTaxForm([
      "Form W-2 Wage and Tax Statement 2026",
      "Box 5 Medicare wages and tips: 50,000.00",
      "Box 6 Medicare tax withheld: 800.00",
    ].join("\n"));
    expect(mismatch?.flags?.some((f) => f.code === "MEDICARE_TAX_MISMATCH")).toBe(true);

    const addl = parseTaxForm([
      "Form W-2 Wage and Tax Statement 2026",
      "Box 5 Medicare wages and tips: 250,000.00",
      "Box 6 Medicare tax withheld: 4,075.00",
    ].join("\n"));
    expect(addl?.boxes.find((b) => b.box === "6")?.amountCents).toBe(407_500);
    expect(addl?.flags?.some((f) => f.code === "MEDICARE_TAX_MISMATCH") ?? false).toBe(false);

    const addlBad = parseTaxForm([
      "Form W-2 Wage and Tax Statement 2026",
      "Box 5 Medicare wages and tips: 250,000.00",
      "Box 6 Medicare tax withheld: 3,625.00",
    ].join("\n"));
    expect(addlBad?.flags?.some((f) => f.code === "MEDICARE_TAX_MISMATCH")).toBe(true);
  });
});

describe("P1 multi-lot 1099-B parsing and gain/loss tie-out", () => {
  it("extracts every labeled lot and ties summary proceeds, basis, and gain/loss to the cent", () => {
    const lots = parse1099BLots(MULTI_LOT_TIED);
    expect(lots).toHaveLength(2);
    expect(lots[0]?.cusip).toBe("037833100");
    expect(lots[0]?.dateAcquired).toBe("2026-01-15");
    expect(lots[0]?.dateSold).toBe("2026-03-01");
    expect(lots[0]?.proceedsCents).toBe(100_000);
    expect(lots[0]?.basisCents).toBe(80_000);
    expect(lots[0]?.term).toBe("short-term");
    expect(lots[0]?.covered).toBe(true);
    expect(lots[1]?.washSaleCents).toBe(2_500);
    expect(lots[1]?.gainLossCents).toBe(7_500);
    expect(parse1099BSummary(MULTI_LOT_TIED)).toEqual({
      proceedsCents: 150_000,
      basisCents: 125_000,
      gainLossCents: 27_500,
    });

    const form = parseTaxForm(MULTI_LOT_TIED);
    expect(form?.lots).toHaveLength(2);
    expect(form?.boxes.find((b) => b.box === "1d")?.amountCents).toBe(150_000);
    expect(form?.boxes.find((b) => b.box === "1e")?.amountCents).toBe(125_000);
    expect(form?.flags?.some((f) => f.code === "B1099_LOT_SUMMARY_MISMATCH") ?? false).toBe(false);
  });

  it("raises a mismatch flag when lot sums do not equal the reported summary", () => {
    const broken = MULTI_LOT_TIED.replace("Total proceeds: 1,500.00", "Total proceeds: 1,500.01");
    const form = parseTaxForm(broken);
    expect(form?.lotSummary?.proceedsCents).toBe(150_001);
    expect(form?.flags?.some((f) => f.code === "B1099_LOT_SUMMARY_MISMATCH")).toBe(true);
  });

  it("parses tabular lots with long-term noncovered section headers", () => {
    const text = [
      "Form 1099-B 2026",
      "Long-term noncovered",
      "XYZ CUSIP 123456789  01/10/2024  06/01/2026  2,000.00  1,500.00  0.00",
      "ABC  03/01/2023  07/15/2026  800.00  900.00  0.00",
      "Summary proceeds: 2,800.00",
      "Summary cost basis: 2,400.00",
      "Summary gain or loss: 400.00",
    ].join("\n");
    const form = parseTaxForm(text);
    expect(form?.lots).toHaveLength(2);
    expect(form?.lots?.[0]?.term).toBe("long-term");
    expect(form?.lots?.[0]?.covered).toBe(false);
    expect(form?.lots?.[0]?.cusip).toBe("123456789");
    expect(form?.flags?.some((f) => f.code === "B1099_LOT_SUMMARY_MISMATCH") ?? false).toBe(false);
  });
});

describe("P1 impossible calendar dates and incomplete reconcile gate", () => {
  it("rejects impossible dates during CSV and statement parsing", () => {
    expect(looksLikeCalendarDate("2026-02-31")).toBe(true);
    expect(isImpossibleCalendarDate("2026-02-31")).toBe(true);
    expect(isImpossibleCalendarDate("2024-02-29")).toBe(false);
    expect(isImpossibleCalendarDate("02/31")).toBe(true);
    expect(isImpossibleCalendarDate("February 31, 2026")).toBe(true);
    expect(() => { assertPossibleCalendarDate("2026-04-31"); }).toThrow(/INVALID_CALENDAR_DATE/);
    expect(() => parseCsvTables("Date,Description,Amount\n2026-02-31,Fee,10.00\n", "bad.csv"))
      .toThrow(/INVALID_CALENDAR_DATE/);
    expect(() => parseBankStatementText([
      "Opening Balance: 100.00",
      "Date Description Amount Balance",
      "2026-02-31 Fee -10.00 90.00",
      "Closing Balance: 90.00",
    ].join("\n"), "bad.txt")).toThrow(/INVALID_CALENDAR_DATE/);
    expect(() => parseJsonDocument(JSON.stringify({
      tables: [{
        headers: ["Date", "Amount"],
        rows: [{ date: "2026-02-31", cells: [{ raw: "2026-02-31" }, { raw: "1.00" }] }],
      }],
    }), "bad.json")).toThrow(/INVALID_CALENDAR_DATE/);
  });

  it("fails closed on incomplete reconciliation and leftover invalid dates", async () => {
    const incomplete = reconcileBankStatementTable({
      id: "stmt",
      title: "Stmt",
      documentType: "bank_statement",
      headers: ["Date", "Description", "Amount", "Balance"],
      rows: [{ rowIndex: 0, description: "x", cells: [] }],
    });
    expect(incomplete.status).toBe("incomplete");
    expect(reconciliationFailed(incomplete)).toBe(true);
    expect(() => { assertReconciliationAllowsEmit(incomplete, true); }).toThrow(new RegExp(RECONCILIATION_INCOMPLETE));

    const gated = applyReconciliationGate({
      fidelityScore: 100, passed: true, flags: [], checkedRows: 0, checkedBalances: 0, checkedTotals: 0, checkedLineItems: 0,
    }, incomplete);
    expect(gated.passed).toBe(false);
    expect(gated.flags.some((f) => f.code === RECONCILIATION_INCOMPLETE)).toBe(true);

    const leftover = {
      sourceName: "json",
      tables: [{
        id: "t",
        title: "T",
        headers: ["Date"],
        rows: [{ rowIndex: 0, date: "2026-02-31", cells: [{ raw: "2026-02-31", value: "2026-02-31", type: "text" as const }] }],
      }],
    };
    expect(documentHasImpossibleDate(leftover)).toBe(true);
    expect(() => { assertDocumentCalendarDates(leftover); }).toThrow(/INVALID_CALENDAR_DATE/);
    expect(() => {
      assertReconciliationAllowsEmit(
        { balanced: true, discrepancyCents: 0, status: "not_applicable", period: null, rowChecks: [] },
        false,
        leftover,
      );
    }).toThrow(/INVALID_CALENDAR_DATE/);

    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "spx-wave4-"));
    const intake = path.join(tmp, "in");
    const output = path.join(tmp, "out");
    await Promise.all([fs.mkdir(intake), fs.mkdir(output)]);
    try {
      await fs.writeFile(path.join(intake, "bad-date.csv"), "Date,Description,Amount\n2026-02-31,Fee,10.00\n");
      await expect(convertFileInAirgap("bad-date.csv", { airgap: { intakeDir: intake, outputDir: output } }))
        .rejects.toThrow(/INVALID_CALENDAR_DATE/);
      expect(await fs.readdir(output)).toEqual([]);

      await fs.writeFile(
        path.join(intake, "incomplete.csv"),
        "Date,Description,Amount,Balance\n2026-12-01,Fee,10.00,\n",
      );
      await expect(convertFileInAirgap("incomplete.csv", { airgap: { intakeDir: intake, outputDir: output } }))
        .rejects.toThrow(/RECONCILIATION_INCOMPLETE/);
      expect(await fs.readdir(output)).toEqual([]);

      const cli = makeIo();
      const failed = await runCli(["convert", "incomplete.csv", "--intake-dir", intake, "--output-dir", output], cli.io);
      expect(failed.exitCode).toBe(1);
      expect(cli.getErr()).toContain("RECONCILIATION_INCOMPLETE");

      const verifyIo = makeIo();
      const verified = await runCli(["verify", path.join(intake, "bad-date.csv")], verifyIo.io);
      expect(verified.exitCode).toBe(1);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  it("still converts a valid dated CSV after the fail-closed date gate", async () => {
    const pipe = await runPipeline({
      sourceName: "ok.json",
      tables: parseCsvTables("Date,Description,Amount\n2026-12-01,Fee,10.00\n", "ok.csv").tables,
    });
    expect(pipe.verification.passed).toBe(true);
  });
});
