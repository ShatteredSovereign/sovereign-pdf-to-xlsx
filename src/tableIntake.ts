/**
 * Built-in CSV/TSV/JSON table intake for the conversion pipeline.
 *
 * @packageDocumentation
 */
import * as path from "node:path";
import { assertSupportedTableBytes } from "./csvRecords.js";
import { getUnsupportedInputHint, parseJsonDocument } from "./parser.js";
import { parseTableOrStatement } from "./textIntake.js";
import type { ExtractedDocument, PipelineOptions } from "./types.js";

function parseBuiltInTableBytes(rawBytes: Uint8Array, fileName: string, ext: string): ExtractedDocument {
  if (ext !== ".json" && ext !== ".csv" && ext !== ".tsv") {
    throw new Error(`Unsupported input format "${ext || "(none)"}". ${getUnsupportedInputHint(ext)}`);
  }
  assertSupportedTableBytes(rawBytes, fileName);
  const text = new TextDecoder("utf-8").decode(rawBytes);
  if (ext === ".json") return parseJsonDocument(text, fileName);
  return parseTableOrStatement(text, fileName, ext === ".tsv" ? "\t" : ",");
}

/** Parses file bytes with an optional extractor adapter, else built-in tables. */
export async function parseFileBytes(
  rawBytes: Uint8Array,
  fileName: string,
  options: PipelineOptions,
): Promise<ExtractedDocument> {
  const ext = path.extname(fileName).toLowerCase();
  if (options.extractor !== undefined && options.extractor.supports(ext)) {
    return options.extractor.extract(rawBytes, fileName);
  }
  return parseBuiltInTableBytes(rawBytes, fileName, ext);
}
