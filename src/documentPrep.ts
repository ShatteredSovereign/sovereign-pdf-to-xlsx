/**
 * Prepares sanitized documents by parsing tax forms or stitching bank statements.
 *
 * @packageDocumentation
 */
import { parseBankStatementText } from "./bankParse.js";
import { stitchBankStatementDocument } from "./bankStitch.js";
import { parseTaxForm, taxFormToDocument } from "./taxForms.js";
import type { ParsedTaxForm } from "./taxTypes.js";
import type { ExtractedDocument } from "./types.js";

/** Result of specialized document preparation. */
export interface PreparedDocument {
  readonly document: ExtractedDocument;
  readonly taxForm: ParsedTaxForm | null;
}

function documentText(doc: ExtractedDocument): string {
  if (doc.rawText !== undefined && doc.rawText.trim() !== "") {
    return doc.rawText;
  }
  return doc.tables
    .flatMap((t) => [t.title, ...t.headers, ...t.rows.map((r) => r.cells.map((c) => c.raw).join(" "))])
    .join("\n");
}

function prepareTaxForm(doc: ExtractedDocument, text: string): PreparedDocument | null {
  const form = parseTaxForm(text);
  if (form === null) return null;
  const parsed = taxFormToDocument(form, doc.sourceName, text);
  return { document: { ...parsed, ...(doc.pageCount !== undefined ? { pageCount: doc.pageCount } : {}) }, taxForm: form };
}

function prepareBankText(doc: ExtractedDocument, text: string): ExtractedDocument | null {
  const parsed = parseBankStatementText(text, doc.sourceName);
  if (parsed === null) return null;
  return {
    ...parsed,
    ...(doc.pageCount !== undefined ? { pageCount: doc.pageCount } : {}),
    ...(doc.extractor !== undefined ? { extractor: doc.extractor } : {}),
  };
}

/**
 * Parses tax forms or stitches multi-page bank statements before verification.
 */
export function prepareFinancialDocument(doc: ExtractedDocument): PreparedDocument {
  const text = documentText(doc);
  const tax = prepareTaxForm(doc, text);
  if (tax !== null) {
    return tax;
  }
  const fromText = doc.tables.length === 0 || doc.tables.every((t) => t.rows.length === 0)
    ? prepareBankText(doc, text)
    : null;
  const base = fromText ?? doc;
  return { document: stitchBankStatementDocument(base), taxForm: null };
}
