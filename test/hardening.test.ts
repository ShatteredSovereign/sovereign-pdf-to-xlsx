import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import {
  assertSupportedTableBytes,
  convertFileInAirgap,
  emitXlsxWorkbook,
  neutralizeSpreadsheetFormula,
  parseCsvTables,
  verifyDocumentMath,
} from "../src/index.js";
import type { AuditTrail, ExtractedDocument } from "../src/types.js";

function sampleDoc(amount: number): ExtractedDocument {
  return {
    sourceName: "sample.csv",
    tables: [
      {
        id: "t1",
        title: "Ledger",
        headers: ["Desc", "Amount"],
        openingBalance: 100,
        closingBalance: 150,
        rows: [
          {
            rowIndex: 0,
            description: "Item",
            quantity: 1,
            rate: 50,
            amount,
            balance: 150,
            cells: [{ raw: "Item", value: "Item", type: "text" }, { raw: String(amount), value: amount, type: "number" }],
          },
        ],
      },
    ],
  };
}

describe("failure-mode hardening regressions", () => {
  it("neutralizes spreadsheet formulas preceded by leading spaces or newlines (FM-016)", () => {
    expect(neutralizeSpreadsheetFormula(" =CMD|' /C calc'!A0")).toBe("' =CMD|' /C calc'!A0");
    expect(neutralizeSpreadsheetFormula("   +1+1")).toBe("'   +1+1");
    expect(neutralizeSpreadsheetFormula("\n@SUM(A1:A2)")).toBe("'\n@SUM(A1:A2)");
    expect(neutralizeSpreadsheetFormula("  Normal description")).toBe("  Normal description");
  });

  it("fails closed on NaN/Infinity tolerance and flags NaN monetary amounts in verifyDocumentMath (FM-029)", () => {
    expect(() => verifyDocumentMath(sampleDoc(50), { pennyTolerance: Number.NaN })).toThrow(RangeError);
    expect(() => verifyDocumentMath(sampleDoc(50), { minConfidence: -0.1 })).toThrow(RangeError);
    const res = verifyDocumentMath(sampleDoc(Number.NaN));
    expect(res.passed).toBe(false);
    expect(res.flags.some((f) => f.code === "LINE_ITEM_MISMATCH")).toBe(true);
  });

  it("never emits raw NaN or Infinity inside OOXML numeric <v> cells (FM-029)", () => {
    const doc = sampleDoc(Number.NaN);
    const ver = verifyDocumentMath(doc);
    const audit: AuditTrail = {
      inputSha256: "a",
      outputSha256: "b",
      sourceName: "sample.csv",
      sanitizerClean: true,
      quarantined: false,
      findingCount: 0,
      airgapSummary: "none",
      fidelityScore: Number.NaN,
      escalations: [],
      createdAt: "2026-12-25T00:00:00.000Z",
    };
    const wb = emitXlsxWorkbook(doc, ver, audit);
    const raw = Buffer.from(wb.buffer).toString("latin1");
    expect(raw).not.toContain("<v>NaN</v>");
    expect(raw).not.toContain("<v>Infinity</v>");
  });

  it("rejects NaN maxInputBytes and writes output atomically in convertFileInAirgap (FM-006 / FM-029)", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "pdf2xlsx-hardening-"));
    const intakeDir = path.join(root, "intake");
    const outputDir = path.join(root, "output");
    await fs.mkdir(intakeDir);
    await fs.mkdir(outputDir);
    await fs.writeFile(path.join(intakeDir, "in.csv"), "Desc,Amount\nWidget,50\n");
    await expect(
      convertFileInAirgap("in.csv", { airgap: { intakeDir, outputDir, maxInputBytes: Number.NaN } }),
    ).rejects.toThrow(RangeError);
    const ok = await convertFileInAirgap("in.csv", { airgap: { intakeDir, outputDir } });
    expect(ok.outputPath).toBeDefined();
    const outFiles = await fs.readdir(outputDir);
    expect(outFiles.filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  it("rejects PDF/ZIP/NUL/empty payloads presented as text tables (FM-027)", () => {
    expect(() => assertSupportedTableBytes(new Uint8Array(), "empty.csv")).toThrow(/empty/);
    expect(() => assertSupportedTableBytes(Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d]), "poly.csv")).toThrow(/PDF/);
    expect(() => assertSupportedTableBytes(Uint8Array.from([0x50, 0x4b, 0x03, 0x04]), "zip.csv")).toThrow(/ZIP/);
    expect(() => assertSupportedTableBytes(Uint8Array.from([0x44, 0x00, 0x41]), "nul.csv")).toThrow(/NUL/);
  });

  it("flags NaN money text and non-finite JSON amounts instead of fidelity 100 (FM-029)", () => {
    const doc = parseCsvTables("Date,Description,Amount,Balance\n2026-12-01,Bad,NaN,-\n", "nan.csv");
    const res = verifyDocumentMath(doc);
    expect(res.passed).toBe(false);
    expect(res.flags.some((f) => f.code === "NON_NUMERIC_VALUE")).toBe(true);

    const infDoc = sampleDoc(50);
    const poisoned = {
      ...infDoc,
      tables: infDoc.tables.map((t) => ({
        ...t,
        rows: t.rows.map((r) => ({ ...r, amount: Number.POSITIVE_INFINITY })),
      })),
    };
    const inf = verifyDocumentMath(poisoned);
    expect(inf.passed).toBe(false);
    expect(inf.flags.some((f) => f.code === "NON_FINITE_VALUE")).toBe(true);
  });

  it("fails closed on empty, polyglot, truncated, and quoted-newline CSV converts (FM-007/FM-027)", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "pdf2xlsx-cli-gap-"));
    const intakeDir = path.join(root, "intake");
    const outputDir = path.join(root, "output");
    await fs.mkdir(intakeDir);
    await fs.mkdir(outputDir);
    try {
      await fs.writeFile(path.join(intakeDir, "empty.csv"), "");
      await expect(convertFileInAirgap("empty.csv", { airgap: { intakeDir, outputDir } })).rejects.toThrow(/empty/);

      await fs.mkdir(path.join(intakeDir, "adir"));
      await expect(convertFileInAirgap("adir", { airgap: { intakeDir, outputDir } })).rejects.toThrow(/not a regular file|Airgap path/);

      await fs.writeFile(path.join(intakeDir, "blank.csv"), "   \n");
      await expect(convertFileInAirgap("blank.csv", { airgap: { intakeDir, outputDir } })).rejects.toThrow(/no extractable table rows/);

      await fs.writeFile(path.join(intakeDir, "poly.csv"), "%PDF-1.4\nDate,Amount\n2026-12-01,10\n");
      await expect(convertFileInAirgap("poly.csv", { airgap: { intakeDir, outputDir } })).rejects.toThrow(/PDF/);

      await fs.writeFile(path.join(intakeDir, "trunc.csv"), "Date,Description,Amount,Balance\n2026-12-02,Cloud Hos\n");
      await expect(convertFileInAirgap("trunc.csv", { airgap: { intakeDir, outputDir } })).rejects.toThrow(/truncated or ragged/);

      await fs.writeFile(path.join(intakeDir, "qnl.csv"), 'Date,Description,Amount\n2026-12-01,"line1\nline2",10.00\n');
      const ok = await convertFileInAirgap("qnl.csv", { airgap: { intakeDir, outputDir } });
      expect(ok.verification.passed).toBe(true);
      expect(ok.document.tables[0]?.rows[0]?.amount).toBe(10);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});
