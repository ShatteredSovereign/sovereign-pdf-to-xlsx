/**
 * Financial table parsers (CSV/TSV/JSON) compatible with Sovereign extractors.
 *
 * @packageDocumentation
 */
import * as path from "node:path";
import { FORBIDDEN_KEYS } from "./constants.js";
import { assertRectangularRows, parseCsvRecords } from "./csvRecords.js";
import { assertPossibleCalendarDate, typedDateCell } from "./calendarDates.js";
import { getUnsupportedInputHint, normalizeIsoDate, normalizeMoney } from "./normalizers.js";
import { joinPageTexts, parseSpecializedPages, specializeEmptyTables } from "./pageIntake.js";
import type {
  ExtractedDocument,
  ExtractedRow,
  ExtractedTable,
  TableCell,
} from "./types.js";

export { getUnsupportedInputHint, normalizeIsoDate, normalizeMoney };
export { assertSupportedTableBytes } from "./csvRecords.js";

type ColumnRole = "date" | "description" | "quantity" | "rate" | "amount" | "debit" | "credit" | "balance";

const ROLE_RULES: readonly (readonly [ColumnRole, readonly string[]])[] = [
  ["date", ["date"]],
  ["description", ["desc", "memo", "payee", "item"]],
  ["quantity", ["qty", "quantity"]],
  ["rate", ["rate", "unit price", "price"]],
  ["balance", ["balance"]],
  ["debit", ["debit", "withdrawal"]],
  ["credit", ["credit", "deposit"]],
  ["amount", ["amount", "total"]],
];

function detectColumnRole(header: string): ColumnRole | null {
  const h = header.trim().toLowerCase();
  for (const [role, keywords] of ROLE_RULES) {
    if (keywords.some((kw) => h.includes(kw))) {
      return role;
    }
  }
  return null;
}

function buildTypedCell(raw: string, role: ColumnRole | null): TableCell {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { raw: "", value: null, type: "empty" };
  }
  if (role === "date") {
    return typedDateCell(trimmed);
  }
  if (role !== "description") {
    const num = normalizeMoney(trimmed);
    if (num !== null) {
      return { raw: trimmed, value: num, type: "number" };
    }
  }
  return { raw: trimmed, value: trimmed, type: "text" };
}

function assignRowField(
  target: Map<ColumnRole, string | number>,
  role: ColumnRole | null,
  cell: TableCell,
): void {
  const val = cell.value;
  if (role === null || val === undefined || val === null) {
    return;
  }
  const wantsString = role === "date" || role === "description";
  const matchesType = wantsString ? typeof val === "string" : typeof val === "number";
  if (matchesType) {
    target.set(role, val);
  }
}

function pickStr(map: Map<ColumnRole, string | number>, role: ColumnRole): string | undefined {
  const v = map.get(role);
  return typeof v === "string" ? v : undefined;
}

function pickNum(map: Map<ColumnRole, string | number>, role: ColumnRole): number | undefined {
  const v = map.get(role);
  return typeof v === "number" ? v : undefined;
}

function attachNumericFields(map: Map<ColumnRole, string | number>): Partial<ExtractedRow> {
  const quantity = pickNum(map, "quantity");
  const rate = pickNum(map, "rate");
  const amount = pickNum(map, "amount");
  const debit = pickNum(map, "debit");
  const credit = pickNum(map, "credit");
  const balance = pickNum(map, "balance");
  return {
    ...(quantity !== undefined ? { quantity } : {}),
    ...(rate !== undefined ? { rate } : {}),
    ...(amount !== undefined ? { amount } : {}),
    ...(debit !== undefined ? { debit } : {}),
    ...(credit !== undefined ? { credit } : {}),
    ...(balance !== undefined ? { balance } : {}),
  };
}

function buildCsvRow(
  rawFields: readonly string[],
  roles: readonly (ColumnRole | null)[],
  rowIndex: number,
): ExtractedRow {
  const mapped = new Map<ColumnRole, string | number>();
  const cells = roles.map((role, idx) => {
    const cell = buildTypedCell(rawFields[idx] ?? "", role);
    assignRowField(mapped, role, cell);
    return cell;
  });
  const date = pickStr(mapped, "date");
  const description = pickStr(mapped, "description");
  return {
    rowIndex,
    cells,
    ...(date !== undefined ? { date } : {}),
    ...(description !== undefined ? { description } : {}),
    ...attachNumericFields(mapped),
  };
}

/**
 * Parses a CSV or TSV table string into an ExtractedDocument with typed financial columns.
 */
export function parseCsvTables(
  content: string,
  sourceName: string,
  delimiter = ",",
): ExtractedDocument {
  const records = parseCsvRecords(content, delimiter);
  if (records.length === 0) {
    return { sourceName, extractor: "csv-parser", tables: [], rawText: content };
  }
  const headers = (records[0] ?? []).map((h) => h.trim());
  assertRectangularRows(headers, records);
  const roles = headers.map((h) => detectColumnRole(h));
  const rows = records.slice(1).map((fields, idx) => buildCsvRow(fields, roles, idx));
  const table: ExtractedTable = {
    id: "table-1",
    title: path.basename(sourceName, path.extname(sourceName)) || "Extracted Table",
    documentType: "generic",
    headers,
    rows,
  };
  return { sourceName, extractor: "csv-parser", pageCount: 1, tables: [table], rawText: content };
}

function assertNoForbiddenKeys(value: unknown): void {
  if (typeof value !== "object" || value === null) {
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      assertNoForbiddenKeys(item);
    }
    return;
  }
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new Error(`Rejected forbidden prototype key in JSON input: "${key}".`);
    }
    assertNoForbiddenKeys((value as Record<string, unknown>)[key]);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertFiniteNumberField(value: unknown, label: string): void {
  if (typeof value === "number" && !Number.isFinite(value)) {
    throw new Error(`JSON field "${label}" must be a finite number.`);
  }
}

function assertJsonRowShape(row: unknown, tableIndex: number, rowIdx: number): void {
  if (!isRecord(row) || !Array.isArray(row["cells"])) {
    throw new Error(`JSON table ${tableIndex} row ${rowIdx} must include a cells array.`);
  }
  for (const key of ["quantity", "rate", "amount", "debit", "credit", "balance", "confidence"]) {
    assertFiniteNumberField(row[key], `tables[${tableIndex}].rows[${rowIdx}].${key}`);
  }
  if (typeof row["date"] === "string") {
    assertPossibleCalendarDate(row["date"]);
  }
}

function assertJsonTableShape(table: unknown, index: number): void {
  if (!isRecord(table) || !Array.isArray(table["headers"]) || !Array.isArray(table["rows"])) {
    throw new Error(`JSON table ${index} must include headers and rows arrays.`);
  }
  assertFiniteNumberField(table["openingBalance"], `tables[${index}].openingBalance`);
  assertFiniteNumberField(table["closingBalance"], `tables[${index}].closingBalance`);
  table["rows"].forEach((row, rowIdx) => {
    assertJsonRowShape(row, index, rowIdx);
  });
}

function assertJsonTables(tables: readonly unknown[]): ExtractedTable[] {
  tables.forEach((table, index) => {
    assertJsonTableShape(table, index);
  });
  return tables as ExtractedTable[];
}

function parsePagesFallback(
  pages: readonly unknown[],
  sourceName: string,
  extractor: string,
): ExtractedDocument {
  const joined = joinPageTexts(pages);
  const parsed = parseCsvTables(joined, sourceName, ",");
  return {
    ...parsed,
    extractor,
    pageCount: pages.length,
    rawText: joined,
  };
}

/**
 * Parses a JSON document payload (native ExtractedDocument or sovereign-pdf-extract
 * compatible output) while rejecting prototype-pollution keys.
 */
function buildTablesDocument(
  parsed: Record<string, unknown>,
  resolvedSource: string,
  extractor: string,
  tables: ExtractedTable[],
): ExtractedDocument {
  const pageCount = typeof parsed["pageCount"] === "number" ? parsed["pageCount"] : undefined;
  const rawText = typeof parsed["rawText"] === "string" ? parsed["rawText"] : undefined;
  return {
    sourceName: resolvedSource,
    extractor,
    tables,
    ...(pageCount !== undefined ? { pageCount } : {}),
    ...(rawText !== undefined ? { rawText } : {}),
  };
}

/**
 * Parses a JSON document payload (native ExtractedDocument or sovereign-pdf-extract
 * compatible output) while rejecting prototype-pollution keys.
 */
export function parseJsonDocument(content: string, sourceName: string): ExtractedDocument {
  const parsed: unknown = JSON.parse(content);
  assertNoForbiddenKeys(parsed);
  if (!isRecord(parsed)) {
    throw new Error("JSON document root must be an object.");
  }
  const resolvedSource = typeof parsed["sourceName"] === "string" ? parsed["sourceName"] : sourceName;
  const extractor = typeof parsed["extractor"] === "string" ? parsed["extractor"] : "json-input";
  if (Array.isArray(parsed["tables"])) {
    const tables = assertJsonTables(parsed["tables"]);
    const built = buildTablesDocument(parsed, resolvedSource, extractor, tables);
    return specializeEmptyTables(built);
  }
  if (Array.isArray(parsed["pages"])) {
    const specialized = parseSpecializedPages(parsed["pages"], resolvedSource, extractor);
    if (specialized !== null) {
      return specialized;
    }
    return parsePagesFallback(parsed["pages"], resolvedSource, extractor);
  }
  throw new Error('JSON document must contain a "tables" array or a "pages" array.');
}
