/**
 * Zero-dependency pure-TypeScript OOXML workbook emitter.
 *
 * @packageDocumentation
 */
import * as crypto from "node:crypto";
import { buildReconciliationSheet, buildTaxFormSheet } from "./xlsxExtraSheets.js";
import {
  colIndexToLetter,
  formatBbox,
  makeFormulaCellXml,
  makeNumberCellXml,
  makeOptionalNumberXml,
  makeTextCellXml,
  STYLE_CURRENCY,
  STYLE_DATE,
  STYLE_DEFAULT,
  STYLE_ERR_CURRENCY,
  STYLE_ERR_TEXT,
  STYLE_HEADER,
  STYLE_TOTAL_CURRENCY,
  STYLE_WARN_CURRENCY,
  STYLE_WARN_TEXT,
} from "./xlsxCells.js";
import { buildStaticOoxmlEntries, WORKBOOK_SHEET_NAMES, wrapWorksheetXml } from "./xlsxTemplates.js";
import { createZipBuffer } from "./zipWriter.js";
import type { ZipEntryInput } from "./zipWriter.js";
import type { BankReconciliation } from "./bankTypes.js";
import type { ParsedTaxForm } from "./taxTypes.js";
import type {
  AuditTrail,
  ExtractedDocument,
  ExtractedRow,
  ExtractedTable,
  MathVerificationResult,
  ReviewFlag,
  TableCell,
  WorkbookEmitResult,
} from "./types.js";

const TABLES_SHEET_COLS = 12;
const AUDIT_SHEET_COLS = 9;
const FIRST_DATA_ROW = 2;
const AUDIT_ESC_GAP = 3;

export { colIndexToLetter } from "./xlsxCells.js";

function rowFlagSeverity(
  tableId: string,
  rowIndex: number,
  flags: readonly ReviewFlag[],
): "error" | "warning" | null {
  let hasWarn = false;
  for (const f of flags) {
    if (f.tableId === tableId && f.rowIndex === rowIndex) {
      if (f.severity === "error") return "error";
      hasWarn = true;
    }
  }
  return hasWarn ? "warning" : null;
}

function pickCellStyle(cell: TableCell, severity: "error" | "warning" | null): number {
  if (cell.type === "number") {
    if (severity === "error") return STYLE_ERR_CURRENCY;
    if (severity === "warning") return STYLE_WARN_CURRENCY;
    return STYLE_CURRENCY;
  }
  if (severity === "error") return STYLE_ERR_TEXT;
  if (severity === "warning") return STYLE_WARN_TEXT;
  return cell.type === "date" ? STYLE_DATE : STYLE_DEFAULT;
}

function renderDataCell(ref: string, cell: TableCell, severity: "error" | "warning" | null): string {
  const style = pickCellStyle(cell, severity);
  if (cell.type === "number" && typeof cell.value === "number" && Number.isFinite(cell.value)) {
    return makeNumberCellXml(ref, cell.value, style);
  }
  const text = cell.value !== undefined && cell.value !== null ? String(cell.value) : cell.raw;
  return makeTextCellXml(ref, text, style);
}

function renderTableHeaderRow(table: ExtractedTable, excelRow: number): string {
  const headers = [...table.headers, "Page", "BBox", "Review Status"];
  const cells = headers.map((h, col) =>
    makeTextCellXml(`${colIndexToLetter(col)}${excelRow}`, h, STYLE_HEADER),
  );
  return `<row r="${excelRow}">${cells.join("")}</row>`;
}

function severityMeta(sev: "error" | "warning" | null): { style: number; label: string } {
  if (sev === "error") return { style: STYLE_ERR_TEXT, label: "ERROR" };
  if (sev === "warning") return { style: STYLE_WARN_TEXT, label: "WARNING" };
  return { style: STYLE_DEFAULT, label: "OK" };
}

function renderTableDataRow(
  table: ExtractedTable,
  row: ExtractedRow,
  excelRow: number,
  flags: readonly ReviewFlag[],
): string {
  const sev = rowFlagSeverity(table.id, row.rowIndex, flags);
  const { style: statusStyle, label: statusLabel } = severityMeta(sev);
  const xmlCells: string[] = [];

  for (let col = 0; col < table.headers.length; col += 1) {
    const cell = row.cells[col] ?? { raw: "", value: null, type: "empty" as const };
    xmlCells.push(renderDataCell(`${colIndexToLetter(col)}${excelRow}`, cell, sev));
  }
  const baseCol = table.headers.length;
  xmlCells.push(makeOptionalNumberXml(`${colIndexToLetter(baseCol)}${excelRow}`, row.citation?.page, statusStyle, statusStyle));
  xmlCells.push(makeTextCellXml(`${colIndexToLetter(baseCol + 1)}${excelRow}`, formatBbox(row.citation), statusStyle));
  xmlCells.push(makeTextCellXml(`${colIndexToLetter(baseCol + FIRST_DATA_ROW)}${excelRow}`, statusLabel, statusStyle));
  return `<row r="${excelRow}">${xmlCells.join("")}</row>`;
}

function isNumericColumn(table: ExtractedTable, col: number): boolean {
  return table.rows.some((r) => r.cells[col]?.type === "number");
}

function renderTotalRow(table: ExtractedTable, startRow: number, endRow: number, excelRow: number): string {
  const cells: string[] = [makeTextCellXml(`A${excelRow}`, "TOTAL (LIVE FORMULA)", STYLE_HEADER)];
  for (let col = 1; col < table.headers.length; col += 1) {
    const letter = colIndexToLetter(col);
    if (isNumericColumn(table, col)) {
      cells.push(makeFormulaCellXml(`${letter}${excelRow}`, `SUM(${letter}${startRow}:${letter}${endRow})`, STYLE_TOTAL_CURRENCY));
    } else {
      cells.push(makeTextCellXml(`${letter}${excelRow}`, "", STYLE_DEFAULT));
    }
  }
  return `<row r="${excelRow}">${cells.join("")}</row>`;
}

function renderTieOutCheckRow(table: ExtractedTable, totalRow: number, excelRow: number): string | null {
  if (table.statedColumnTotals === undefined || Object.keys(table.statedColumnTotals).length === 0) {
    return null;
  }
  const cells: string[] = [makeTextCellXml(`A${excelRow}`, "TIE-OUT CHECK (DIFF)", STYLE_HEADER)];
  for (let col = 1; col < table.headers.length; col += 1) {
    const header = table.headers[col] ?? "";
    const stated = table.statedColumnTotals[header];
    const letter = colIndexToLetter(col);
    if (stated !== undefined) {
      cells.push(makeFormulaCellXml(`${letter}${excelRow}`, `ROUND(${letter}${totalRow}-${stated},2)`, STYLE_TOTAL_CURRENCY));
    } else {
      cells.push(makeTextCellXml(`${letter}${excelRow}`, "", STYLE_DEFAULT));
    }
  }
  return `<row r="${excelRow}">${cells.join("")}</row>`;
}

function buildExtractedTablesSheet(doc: ExtractedDocument, verification: MathVerificationResult): string {
  const rowsXml: string[] = [];
  let excelRow = 1;

  for (const table of doc.tables) {
    rowsXml.push(`<row r="${excelRow}">${makeTextCellXml(`A${excelRow}`, `${table.title} (${table.id})`, STYLE_HEADER)}</row>`);
    excelRow += 1;
    rowsXml.push(renderTableHeaderRow(table, excelRow));
    excelRow += 1;
    const dataStart = excelRow;
    for (const row of table.rows) {
      rowsXml.push(renderTableDataRow(table, row, excelRow, verification.flags));
      excelRow += 1;
    }
    const dataEnd = excelRow - 1;
    if (dataEnd >= dataStart) {
      rowsXml.push(renderTotalRow(table, dataStart, dataEnd, excelRow));
      const totalRowNum = excelRow;
      excelRow += 1;
      const checkRow = renderTieOutCheckRow(table, totalRowNum, excelRow);
      if (checkRow !== null) {
        rowsXml.push(checkRow);
        excelRow += 1;
      }
    }
    excelRow += 1;
  }

  return wrapWorksheetXml(rowsXml, TABLES_SHEET_COLS);
}

function renderReviewFlagRow(f: ReviewFlag, r: number): string {
  const style = f.severity === "error" ? STYLE_ERR_TEXT : STYLE_WARN_TEXT;
  const numStyle = f.severity === "error" ? STYLE_ERR_CURRENCY : STYLE_WARN_CURRENCY;
  const cells = [
    makeTextCellXml(`A${r}`, f.id, style),
    makeTextCellXml(`B${r}`, f.severity.toUpperCase(), style),
    makeTextCellXml(`C${r}`, f.code, style),
    makeTextCellXml(`D${r}`, f.tableId, style),
    makeOptionalNumberXml(`E${r}`, f.rowIndex, style, style),
    makeTextCellXml(`F${r}`, f.column ?? "", style),
    makeOptionalNumberXml(`G${r}`, f.expected, numStyle, style),
    makeOptionalNumberXml(`H${r}`, f.actual, numStyle, style),
    makeOptionalNumberXml(`I${r}`, f.discrepancy, numStyle, style),
    makeOptionalNumberXml(`J${r}`, f.citation?.page, style, style),
    makeTextCellXml(`K${r}`, formatBbox(f.citation), style),
    makeTextCellXml(`L${r}`, f.message, style),
  ];
  return `<row r="${r}">${cells.join("")}</row>`;
}

function buildReviewFlagsSheet(verification: MathVerificationResult): string {
  const headers = [
    "Flag ID", "Severity", "Code", "Table", "Row", "Column",
    "Expected", "Actual", "Discrepancy", "Page", "BBox", "Message",
  ];
  const rowsXml: string[] = [
    `<row r="1">${headers.map((h, i) => makeTextCellXml(`${colIndexToLetter(i)}1`, h, STYLE_HEADER)).join("")}</row>`,
  ];
  verification.flags.forEach((f, idx) => {
    rowsXml.push(renderReviewFlagRow(f, idx + FIRST_DATA_ROW));
  });
  return wrapWorksheetXml(rowsXml, headers.length);
}

function buildAuditTrailSheet(audit: AuditTrail): string {
  const kvRows: readonly (readonly [string, string | number])[] = [
    ["Source Name", audit.sourceName],
    ["Input SHA-256", audit.inputSha256],
    ["Sanitizer Clean", String(audit.sanitizerClean)],
    ["Quarantined", String(audit.quarantined)],
    ["Sanitizer Findings", audit.findingCount],
    ["Airgap Policy", audit.airgapSummary],
    ["Fidelity Score", audit.fidelityScore],
    ["Escalation Attempts", audit.escalations.length],
    ["Created At (UTC)", audit.createdAt],
  ];

  const rowsXml: string[] = [
    `<row r="1">${makeTextCellXml("A1", "Audit Field", STYLE_HEADER)}${makeTextCellXml("B1", "Value", STYLE_HEADER)}</row>`,
  ];
  kvRows.forEach(([k, v], idx) => {
    const r = idx + FIRST_DATA_ROW;
    const valXml = typeof v === "number" ? makeNumberCellXml(`B${r}`, v, STYLE_DEFAULT) : makeTextCellXml(`B${r}`, v, STYLE_DEFAULT);
    rowsXml.push(`<row r="${r}">${makeTextCellXml(`A${r}`, k, STYLE_DEFAULT)}${valXml}</row>`);
  });

  let nextRow = kvRows.length + AUDIT_ESC_GAP;
  const escHeaders = ["Flag ID", "Table", "Row", "Provider", "Model", "Status", "Reverified", "Reason", "Timestamp"];
  rowsXml.push(`<row r="${nextRow}">${escHeaders.map((h, i) => makeTextCellXml(`${colIndexToLetter(i)}${nextRow}`, h, STYLE_HEADER)).join("")}</row>`);
  nextRow += 1;

  for (const e of audit.escalations) {
    const vals = [e.flagId, e.tableId, String(e.rowIndex), e.provider, e.model, e.status, String(e.reverified), e.reason, e.timestamp];
    rowsXml.push(`<row r="${nextRow}">${vals.map((v, i) => makeTextCellXml(`${colIndexToLetter(i)}${nextRow}`, v, STYLE_DEFAULT)).join("")}</row>`);
    nextRow += 1;
  }

  return wrapWorksheetXml(rowsXml, AUDIT_SHEET_COLS);
}

/** Optional extra sheets emitted alongside the core workbook. */
export interface WorkbookExtras {
  readonly reconciliation?: BankReconciliation;
  readonly taxForm?: ParsedTaxForm | null;
}

function sheetNamesFor(extras: WorkbookExtras): string[] {
  const names: string[] = [...WORKBOOK_SHEET_NAMES];
  if (extras.taxForm !== undefined && extras.taxForm !== null) {
    names.push("Tax Form");
  }
  return names;
}

function emptyReconciliation(): BankReconciliation {
  return {
    balanced: true,
    discrepancyCents: 0,
    status: "not_applicable",
    period: null,
    rowChecks: [],
  };
}

/**
 * Emits a spec-compliant OOXML .xlsx workbook with typed numbers,
 * ISO dates, live =SUM/=ROUND tie-out formulas, citations, review-flag fills,
 * a Reconciliation sheet, and an optional Tax Form sheet.
 */
export function emitXlsxWorkbook(
  doc: ExtractedDocument,
  verification: MathVerificationResult,
  audit: AuditTrail,
  extras: WorkbookExtras = {},
): WorkbookEmitResult {
  const sheetNames = sheetNamesFor(extras);
  const rec = extras.reconciliation ?? emptyReconciliation();
  const entries: ZipEntryInput[] = [
    ...buildStaticOoxmlEntries(sheetNames),
    { name: "xl/worksheets/sheet1.xml", data: buildExtractedTablesSheet(doc, verification) },
    { name: "xl/worksheets/sheet2.xml", data: buildReviewFlagsSheet(verification) },
    { name: "xl/worksheets/sheet3.xml", data: buildAuditTrailSheet(audit) },
    { name: "xl/worksheets/sheet4.xml", data: buildReconciliationSheet(rec) },
  ];
  if (extras.taxForm !== undefined && extras.taxForm !== null) {
    entries.push({ name: "xl/worksheets/sheet5.xml", data: buildTaxFormSheet(extras.taxForm) });
  }
  const buffer = createZipBuffer(entries);
  const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
  return {
    buffer,
    sheetNames,
    entryCount: entries.length,
    sha256,
    byteLength: buffer.byteLength,
  };
}
