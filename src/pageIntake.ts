/**
 * Specialized intake for sovereign-pdf-extract page payloads.
 *
 * @packageDocumentation
 */
import { parseBankStatementText } from "./bankParse.js";
import { parseTaxForm, taxFormToDocument } from "./taxForms.js";
import type { ExtractedDocument } from "./types.js";


function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Joins page text fields from a pages array. */
export function joinPageTexts(pages: readonly unknown[]): string {
  const parts: string[] = [];
  for (const page of pages) {
    if (isRecord(page) && typeof page["text"] === "string") {
      parts.push(page["text"]);
    }
  }
  return parts.join("\n");
}

/** Re-parses empty-table JSON documents whose rawText is a tax form or bank statement. */
export function specializeEmptyTables(doc: ExtractedDocument): ExtractedDocument {
  if (doc.tables.some((table) => table.rows.length > 0) || doc.rawText === undefined) {
    return doc;
  }
  const specialized = parseSpecializedPages([{ text: doc.rawText }], doc.sourceName, doc.extractor ?? "json-input");
  return specialized ?? doc;
}

/**
 * Tries tax-form and bank-statement parsers on joined page text.
 */
export function parseSpecializedPages(
  pages: readonly unknown[],
  sourceName: string,
  extractor: string,
): ExtractedDocument | null {
  const text = joinPageTexts(pages);
  const form = parseTaxForm(text);
  if (form !== null) {
    return { ...taxFormToDocument(form, sourceName, text), extractor, pageCount: pages.length };
  }
  const bank = parseBankStatementText(text, sourceName);
  if (bank !== null) {
    return { ...bank, extractor, pageCount: pages.length };
  }
  return null;
}
