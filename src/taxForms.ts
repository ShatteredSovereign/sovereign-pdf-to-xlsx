/**
 * Deterministic tax-form dispatcher and ExtractedDocument adapter.
 *
 * @packageDocumentation
 */
import { centsToDollars } from "./moneyCents.js";
import { detectTaxFormKind } from "./taxDetect.js";
import { parse1099 } from "./tax1099.js";
import { parseK1 } from "./taxK1.js";
import { parseW2 } from "./taxW2.js";
import type { ParsedTaxForm, TaxFormBox } from "./taxTypes.js";
import type { ExtractedDocument, ExtractedRow, ExtractedTable, TableCell } from "./types.js";

function parseByKind(text: string, kind: ParsedTaxForm["kind"]): ParsedTaxForm {
  if (kind === "w2") return parseW2(text);
  if (kind === "k1-1065" || kind === "k1-1120s") return parseK1(text, kind);
  return parse1099(text, kind);
}

/**
 * Parses a supported tax form from extracted text, or returns null.
 */
export function parseTaxForm(text: string): ParsedTaxForm | null {
  const kind = detectTaxFormKind(text);
  return kind === null ? null : parseByKind(text, kind);
}

function textCell(raw: string): TableCell {
  return { raw, value: raw, type: "text" };
}

function boxRow(box: TaxFormBox, rowIndex: number): ExtractedRow {
  const amount = box.amountCents !== undefined ? centsToDollars(box.amountCents) : undefined;
  const cells: TableCell[] = [
    textCell(box.box),
    textCell(box.label),
    amount !== undefined ? { raw: String(amount), value: amount, type: "number" } : { raw: "", value: null, type: "empty" },
    textCell(box.text ?? ""),
  ];
  return {
    rowIndex,
    cells,
    description: box.label,
    ...(amount !== undefined ? { amount } : {}),
  };
}

function identityRows(form: ParsedTaxForm, start: number): ExtractedRow[] {
  const pairs: readonly (readonly [string, string])[] = [
    ["kind", form.kind],
    ["taxYear", form.taxYear ?? ""],
    ["payerName", form.payerName ?? ""],
    ["recipientName", form.recipientName ?? ""],
    ["payerTin", form.payerTin?.masked ?? ""],
    ["recipientTin", form.recipientTin?.masked ?? ""],
  ];
  return pairs.map(([label, value], idx) => ({
    rowIndex: start + idx,
    description: label,
    cells: [textCell(label), textCell(label), { raw: "", value: null, type: "empty" as const }, textCell(value)],
  }));
}

/** Converts a parsed tax form into an ExtractedDocument table. */
export function taxFormToDocument(form: ParsedTaxForm, sourceName: string, rawText: string): ExtractedDocument {
  const boxRows = form.boxes.map((box, idx) => boxRow(box, idx));
  const rows = [...boxRows, ...identityRows(form, boxRows.length)];
  const table: ExtractedTable = {
    id: `tax-${form.kind}`,
    title: `Tax Form ${form.kind.toUpperCase()}`,
    documentType: "schedule",
    headers: ["Box", "Label", "Amount", "Text"],
    rows,
  };
  return {
    sourceName,
    extractor: "tax-form-parser",
    tables: [table],
    rawText,
  };
}
