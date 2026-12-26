/**
 * CSV/TSV intake that routes bank-statement text dumps to the statement parser.
 *
 * @packageDocumentation
 */
import { looksLikeBankStatementText, parseBankStatementText } from "./bankParse.js";
import { parseCsvTables } from "./parser.js";
import type { ExtractedDocument } from "./types.js";

function isDelimitedTable(text: string, delimiter: string): boolean {
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === "") continue;
    return line.split(delimiter).length >= 3;
  }
  return false;
}

function parseStatementDump(text: string, sourceName: string): ExtractedDocument | null {
  if (!looksLikeBankStatementText(text)) return null;
  return parseBankStatementText(text, sourceName);
}

/**
 * Parses delimited tables, falling back to bank-statement text intake when needed.
 */
export function parseTableOrStatement(text: string, sourceName: string, delimiter: string): ExtractedDocument {
  const delimited = isDelimitedTable(text, delimiter);
  if (!delimited && looksLikeBankStatementText(text)) {
    const statement = parseStatementDump(text, sourceName);
    if (statement !== null) return statement;
  }
  try {
    return parseCsvTables(text, sourceName, delimiter);
  } catch (err) {
    const statement = parseStatementDump(text, sourceName);
    if (statement !== null) return statement;
    throw err;
  }
}
