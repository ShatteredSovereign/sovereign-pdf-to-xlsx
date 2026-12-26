/**
 * Reconciliation and tax-form worksheet builders for the OOXML emitter.
 *
 * @packageDocumentation
 */
import { neutralizeSpreadsheetFormula } from "./sanitizer.js";
import { wrapWorksheetXml } from "./xlsxTemplates.js";
import type { BankReconciliation } from "./bankTypes.js";
import type { ParsedTaxForm } from "./taxTypes.js";

const STYLE_HEADER = 1;
const STYLE_DEFAULT = 0;
const STYLE_CURRENCY = 2;
const ASCII_UPPER_A = 65;

function xmlEscape(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function textCell(ref: string, raw: string, style: number): string {
  const safe = xmlEscape(neutralizeSpreadsheetFormula(raw));
  return `<c r="${ref}" t="inlineStr" s="${style}"><is><t>${safe}</t></is></c>`;
}

function numCell(ref: string, val: number, style: number): string {
  return `<c r="${ref}" t="n" s="${style}"><v>${val}</v></c>`;
}

function kvText(row: number, key: string, value: string): string {
  return `<row r="${row}">${textCell(`A${row}`, key, STYLE_DEFAULT)}${textCell(`B${row}`, value, STYLE_DEFAULT)}</row>`;
}

function kvNum(row: number, key: string, value: number): string {
  return `<row r="${row}">${textCell(`A${row}`, key, STYLE_DEFAULT)}${numCell(`B${row}`, value, STYLE_CURRENCY)}</row>`;
}

function headerRow(labels: readonly string[]): string {
  const cells = labels.map((h, i) => textCell(`${String.fromCharCode(ASCII_UPPER_A + i)}1`, h, STYLE_HEADER));
  return `<row r="1">${cells.join("")}</row>`;
}

function periodRows(rec: BankReconciliation, start: number): string[] {
  const p = rec.period;
  if (p === null) return [];
  return [
    kvNum(start, "Opening Cents", p.openingCents),
    kvNum(start + 1, "Credits Cents", p.creditsCents),
    kvNum(start + 2, "Debits Cents", p.debitsCents),
    kvNum(start + 3, "Computed Closing Cents", p.computedClosingCents),
    kvNum(start + 4, "Discrepancy Cents", rec.discrepancyCents),
  ];
}

function rowCheckXml(rec: BankReconciliation, start: number): string[] {
  return rec.rowChecks.map((c, idx) => {
    const r = start + idx;
    const cells = [
      numCell(`A${r}`, c.rowIndex, STYLE_DEFAULT),
      numCell(`B${r}`, c.page ?? 0, STYLE_DEFAULT),
      numCell(`C${r}`, c.expectedCents, STYLE_CURRENCY),
      numCell(`D${r}`, c.statedCents ?? 0, STYLE_CURRENCY),
      textCell(`E${r}`, c.matched ? "OK" : "BREAK", STYLE_DEFAULT),
    ];
    return `<row r="${r}">${cells.join("")}</row>`;
  });
}

/** Builds the Reconciliation worksheet XML. */
export function buildReconciliationSheet(rec: BankReconciliation): string {
  const rows: string[] = [
    headerRow(["Field", "Value"]),
    kvText(2, "Status", rec.status),
    kvText(3, "Balanced", String(rec.balanced)),
    kvNum(4, "Discrepancy Cents", rec.discrepancyCents),
    kvText(5, "Offending Row", rec.offendingRowIndex !== undefined ? String(rec.offendingRowIndex) : ""),
    kvText(6, "Offending Page", rec.offendingPage !== undefined ? String(rec.offendingPage) : ""),
    kvText(7, "Warnings", (rec.warnings ?? []).join(" | ")),
    ...periodRows(rec, 9),
  ];
  const checkHeader = 15;
  rows.push(`<row r="${checkHeader}">${["Row", "Page", "Expected Cents", "Stated Cents", "Match"].map((h, i) => textCell(`${String.fromCharCode(ASCII_UPPER_A + i)}${checkHeader}`, h, STYLE_HEADER)).join("")}</row>`);
  rows.push(...rowCheckXml(rec, checkHeader + 1));
  return wrapWorksheetXml(rows, 5);
}

function taxFlagText(form: ParsedTaxForm): string {
  return (form.flags ?? []).map((f) => f.code).join(",");
}

function taxMetaRows(form: ParsedTaxForm): string[] {
  return [
    kvText(2, "Kind", form.kind),
    kvText(3, "Tax Year", form.taxYear ?? ""),
    kvText(4, "Payer Name", form.payerName ?? ""),
    kvText(5, "Recipient Name", form.recipientName ?? ""),
    kvText(6, "Payer TIN", form.payerTin?.masked ?? ""),
    kvText(7, "Recipient TIN", form.recipientTin?.masked ?? ""),
    kvText(8, "Flags", taxFlagText(form)),
  ];
}

/** Builds the Tax Form worksheet XML with formula-safe text cells. */
export function buildTaxFormSheet(form: ParsedTaxForm): string {
  const rows: string[] = [headerRow(["Field", "Value"]), ...taxMetaRows(form)];
  const boxHeader = 10;
  rows.push(`<row r="${boxHeader}">${["Box", "Label", "Amount Cents", "Text"].map((h, i) => textCell(`${String.fromCharCode(ASCII_UPPER_A + i)}${boxHeader}`, h, STYLE_HEADER)).join("")}</row>`);
  form.boxes.forEach((box, idx) => {
    const r = boxHeader + 1 + idx;
    const amount = box.amountCents !== undefined ? numCell(`C${r}`, box.amountCents, STYLE_CURRENCY) : textCell(`C${r}`, "", STYLE_DEFAULT);
    rows.push(`<row r="${r}">${textCell(`A${r}`, box.box, STYLE_DEFAULT)}${textCell(`B${r}`, box.label, STYLE_DEFAULT)}${amount}${textCell(`D${r}`, box.text ?? "", STYLE_DEFAULT)}</row>`);
  });
  return wrapWorksheetXml(rows, 4);
}
