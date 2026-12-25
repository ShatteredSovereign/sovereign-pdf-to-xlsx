/**
 * Deterministic zero-LLM pre-model sanitizer for untrusted documents.
 *
 * Detects and strips Trojan Source bidi overrides, invisible/zero-width
 * characters, Unicode tag characters, control characters, and prompt-injection
 * payloads before any model ever sees document text.
 *
 * @packageDocumentation
 */
import { FORMULA_TRIGGER_CHARS, PROMPT_INJECTION_PHRASES } from "./constants.js";
import type {
  DocumentSanitizeResult,
  ExtractedDocument,
  ExtractedRow,
  ExtractedTable,
  FindingSeverity,
  SanitizerFinding,
  SanitizerResult,
  TableCell,
} from "./types.js";

interface CharClassification {
  readonly code: string;
  readonly severity: FindingSeverity;
  readonly message: string;
}

function isBidiOverride(cp: number): boolean {
  const inMain = cp >= 0x202a && cp <= 0x202e;
  const inIsolate = cp >= 0x2066 && cp <= 0x2069;
  const isMark = cp === 0x061c || cp === 0x200e || cp === 0x200f;
  return inMain || inIsolate || isMark;
}

function isZeroWidthOrInvisible(cp: number): boolean {
  const inZw = cp >= 0x200b && cp <= 0x200d;
  const inFormat = cp >= 0x2060 && cp <= 0x2064;
  return inZw || inFormat || cp === 0xfeff || cp === 0x00ad;
}

function isUnicodeTagOrVariation(cp: number): boolean {
  const inTags = cp >= 0xe0000 && cp <= 0xe007f;
  const inVsSupp = cp >= 0xe0100 && cp <= 0xe01ef;
  return inTags || inVsSupp;
}

function isUnsafeControlChar(cp: number): boolean {
  if (cp === 0x09 || cp === 0x0a || cp === 0x0d) {
    return false;
  }
  return (cp >= 0x00 && cp <= 0x1f) || cp === 0x7f;
}

function classifyCodePoint(cp: number): CharClassification | null {
  if (isBidiOverride(cp)) {
    return {
      code: "TROJAN_SOURCE_BIDI",
      severity: "error",
      message: "Trojan Source bidirectional override/isolate character stripped.",
    };
  }
  if (isUnicodeTagOrVariation(cp)) {
    return {
      code: "UNICODE_TAG_CHAR",
      severity: "error",
      message: "Hidden Unicode tag or supplementary variation selector stripped.",
    };
  }
  if (isZeroWidthOrInvisible(cp)) {
    return {
      code: "INVISIBLE_UNICODE",
      severity: "warning",
      message: "Zero-width or invisible formatting character stripped.",
    };
  }
  if (isUnsafeControlChar(cp)) {
    return {
      code: "CONTROL_CHAR",
      severity: "warning",
      message: "Non-printable ASCII control character stripped.",
    };
  }
  return null;
}

function formatCodePoint(cp: number): string {
  return `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;
}

function makeFinding(
  cls: CharClassification,
  offset: number,
  sample: string,
  location: string | undefined,
): SanitizerFinding {
  return {
    code: cls.code,
    severity: cls.severity,
    message: cls.message,
    offset,
    sample,
    ...(location !== undefined ? { location } : {}),
  };
}

function scanPromptInjections(
  cleanText: string,
  location: string | undefined,
): SanitizerFinding[] {
  const normalized = cleanText.toLowerCase().replace(/\s+/g, " ");
  const hits: SanitizerFinding[] = [];
  for (const phrase of PROMPT_INJECTION_PHRASES) {
    const idx = normalized.indexOf(phrase);
    if (idx !== -1) {
      hits.push({
        code: "PROMPT_INJECTION",
        severity: "error",
        message: `Detected prompt-injection signature: "${phrase}".`,
        offset: idx,
        sample: phrase,
        ...(location !== undefined ? { location } : {}),
      });
    }
  }
  return hits;
}

/**
 * Deterministically scans and sanitizes untrusted text with zero LLM calls.
 * Strips invisible/bidi/tag/control characters and flags prompt-injection payloads.
 */
export function scanUntrustedText(text: string, location?: string): SanitizerResult {
  const findings: SanitizerFinding[] = [];
  const kept: string[] = [];
  let removedCount = 0;
  let offset = 0;

  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    const cls = classifyCodePoint(cp);
    if (cls !== null) {
      removedCount += 1;
      findings.push(makeFinding(cls, offset, formatCodePoint(cp), location));
    } else {
      kept.push(ch);
    }
    offset += ch.length;
  }

  const sanitizedText = kept.join("");
  const injectionFindings = scanPromptInjections(sanitizedText, location);
  const allFindings = [...findings, ...injectionFindings];
  const quarantined = allFindings.some((f) => f.severity === "error");

  return {
    clean: allFindings.length === 0,
    quarantined,
    sanitizedText,
    findings: allFindings,
    removedCount,
  };
}

/**
 * Neutralizes spreadsheet formula injection in untrusted text cells.
 * Prefixes cells starting with =, +, -, @, tab, or CR with a leading apostrophe.
 */
export function neutralizeSpreadsheetFormula(text: string): string {
  if (text.length === 0) {
    return text;
  }
  const first = text.charAt(0);
  const trimmedFirst = text.trimStart().charAt(0);
  if (FORMULA_TRIGGER_CHARS.has(first) || FORMULA_TRIGGER_CHARS.has(trimmedFirst)) {
    return `'${text}`;
  }
  return text;
}

interface SanitizeAccumulator {
  readonly findings: SanitizerFinding[];
  removedCount: number;
}

function applyTextSanitize(
  text: string,
  location: string,
  acc: SanitizeAccumulator,
): string {
  const res = scanUntrustedText(text, location);
  acc.findings.push(...res.findings);
  acc.removedCount += res.removedCount;
  return res.sanitizedText;
}

function sanitizeCell(
  cell: TableCell,
  location: string,
  acc: SanitizeAccumulator,
): TableCell {
  const cleanRaw = applyTextSanitize(cell.raw, location, acc);
  const cleanValue =
    typeof cell.value === "string"
      ? applyTextSanitize(cell.value, `${location}.value`, acc)
      : cell.value;
  return {
    ...cell,
    raw: cleanRaw,
    ...(cleanValue !== undefined ? { value: cleanValue } : {}),
  };
}

function sanitizeRow(
  row: ExtractedRow,
  tableId: string,
  acc: SanitizeAccumulator,
): ExtractedRow {
  const cells = row.cells.map((cell, colIdx) =>
    sanitizeCell(cell, `${tableId}:row${row.rowIndex}:col${colIdx}`, acc),
  );
  const cleanDesc =
    row.description !== undefined
      ? applyTextSanitize(row.description, `${tableId}:row${row.rowIndex}:description`, acc)
      : undefined;
  return {
    ...row,
    cells,
    ...(cleanDesc !== undefined ? { description: cleanDesc } : {}),
  };
}

function sanitizeTable(table: ExtractedTable, acc: SanitizeAccumulator): ExtractedTable {
  const cleanTitle = applyTextSanitize(table.title, `${table.id}:title`, acc);
  const cleanHeaders = table.headers.map((h, idx) =>
    applyTextSanitize(h, `${table.id}:header${idx}`, acc),
  );
  const cleanRows = table.rows.map((row) => sanitizeRow(row, table.id, acc));
  return {
    ...table,
    title: cleanTitle,
    headers: cleanHeaders,
    rows: cleanRows,
  };
}

/**
 * Runs the zero-LLM sanitizer across every text field of an extracted document.
 * Quarantines the document whenever any error-severity finding is detected.
 */
export function sanitizeUntrustedDocument(doc: ExtractedDocument): DocumentSanitizeResult {
  const acc: SanitizeAccumulator = { findings: [], removedCount: 0 };
  const cleanSourceName = applyTextSanitize(doc.sourceName, "document:sourceName", acc);
  const cleanRawText =
    doc.rawText !== undefined
      ? applyTextSanitize(doc.rawText, "document:rawText", acc)
      : undefined;
  const cleanTables = doc.tables.map((t) => sanitizeTable(t, acc));
  const quarantined = acc.findings.some((f) => f.severity === "error");

  return {
    clean: acc.findings.length === 0,
    quarantined,
    document: {
      ...doc,
      sourceName: cleanSourceName,
      tables: cleanTables,
      ...(cleanRawText !== undefined ? { rawText: cleanRawText } : {}),
    },
    findings: acc.findings,
    removedCount: acc.removedCount,
  };
}
