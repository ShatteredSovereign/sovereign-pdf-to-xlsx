/**
 * RFC 4180 CSV/TSV record scanning and text-table intake guards.
 *
 * @packageDocumentation
 */
import * as path from "node:path";
import { getUnsupportedInputHint } from "./normalizers.js";

interface CsvRecordState {
  field: string;
  readonly fields: string[];
  readonly records: string[][];
  inQuotes: boolean;
}

function pushCsvField(st: CsvRecordState): void {
  st.fields.push(st.field);
  st.field = "";
}

function pushCsvRecord(st: CsvRecordState): void {
  pushCsvField(st);
  const blank = st.fields.length === 1 && (st.fields[0] ?? "").trim() === "";
  if (!blank) {
    st.records.push([...st.fields]);
  }
  st.fields.length = 0;
}

function stepQuotedCsvChar(text: string, idx: number, st: CsvRecordState): number {
  const ch = text.charAt(idx);
  if (ch !== '"') {
    st.field += ch;
    return idx;
  }
  if (text.charAt(idx + 1) === '"') {
    st.field += '"';
    return idx + 1;
  }
  st.inQuotes = false;
  return idx;
}

function stepCsvRecordChar(text: string, idx: number, delimiter: string, st: CsvRecordState): number {
  if (st.inQuotes) {
    return stepQuotedCsvChar(text, idx, st);
  }
  const ch = text.charAt(idx);
  if (ch === '"') {
    st.inQuotes = true;
    return idx;
  }
  if (ch === delimiter) {
    pushCsvField(st);
    return idx;
  }
  if (ch === "\n") {
    pushCsvRecord(st);
    return idx;
  }
  st.field += ch;
  return idx;
}

/**
 * Splits CSV/TSV text into records, honoring quoted delimiters and quoted newlines.
 */
export function parseCsvRecords(content: string, delimiter: string): string[][] {
  const text = content.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const st: CsvRecordState = { field: "", fields: [], records: [], inQuotes: false };
  for (let i = 0; i < text.length; i += 1) {
    i = stepCsvRecordChar(text, i, delimiter, st);
  }
  if (st.inQuotes) {
    throw new Error("Unclosed quoted field in CSV/TSV input.");
  }
  if (st.field.length > 0 || st.fields.length > 0) {
    pushCsvRecord(st);
  }
  return st.records;
}

/**
 * Rejects ragged or truncated rows whose field counts do not match the header.
 */
export function assertRectangularRows(headers: readonly string[], records: readonly (readonly string[])[]): void {
  for (let i = 1; i < records.length; i += 1) {
    const width = records[i]?.length ?? 0;
    if (width !== headers.length) {
      throw new Error(
        `CSV/TSV row ${i} has ${width} field(s); expected ${headers.length} (truncated or ragged input).`,
      );
    }
  }
}

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46] as const;
const ZIP_MAGIC = [0x50, 0x4b] as const;

function startsWithMagic(bytes: Uint8Array, magic: readonly number[]): boolean {
  return magic.every((b, i) => bytes[i] === b);
}

/**
 * Rejects empty, binary, PDF, and ZIP/OOXML payloads presented as text tables (FM-027).
 */
export function assertSupportedTableBytes(bytes: Uint8Array, fileName: string): void {
  const base = path.basename(fileName);
  if (bytes.byteLength === 0) {
    throw new Error(`Input file "${base}" is empty.`);
  }
  if (bytes.includes(0)) {
    throw new Error(`Input file "${base}" contains NUL bytes and is not a text table.`);
  }
  if (startsWithMagic(bytes, PDF_MAGIC)) {
    throw new Error(`Input file "${base}" looks like a PDF, not a text table. ${getUnsupportedInputHint(".pdf")}`);
  }
  if (startsWithMagic(bytes, ZIP_MAGIC)) {
    throw new Error(`Input file "${base}" looks like a ZIP/OOXML container, not a text table. ${getUnsupportedInputHint(".xlsx")}`);
  }
}
