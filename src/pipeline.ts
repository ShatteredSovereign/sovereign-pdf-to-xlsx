/**
 * Full extract -> sanitize -> verify -> escalate -> emit .xlsx pipeline.
 *
 * @packageDocumentation
 */
import * as crypto from "node:crypto";
import { constants as fsConstants } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import {
  resolveContainedPath,
  summarizeAirgapPolicy,
  validateAirgapDirectories,
} from "./airgap.js";
import { DEFAULT_MAX_INPUT_BYTES } from "./constants.js";
import { escalateFlaggedRows } from "./escalation.js";
import { assertSupportedTableBytes } from "./csvRecords.js";
import { getUnsupportedInputHint, parseCsvTables, parseJsonDocument } from "./parser.js";
import { sanitizeUntrustedDocument } from "./sanitizer.js";
import { verifyDocumentMath } from "./verifier.js";
import { emitXlsxWorkbook } from "./xlsxWriter.js";
import type {
  AirgapPolicy,
  AuditTrail,
  EscalationAttempt,
  ExtractedDocument,
  MathVerificationResult,
  PipelineOptions,
  PipelineResult,
} from "./types.js";

function sha256Hex(data: string | Uint8Array): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

function buildVerifyOpts(options: PipelineOptions): { pennyTolerance?: number; minConfidence?: number } {
  return {
    ...(options.pennyTolerance !== undefined ? { pennyTolerance: options.pennyTolerance } : {}),
    ...(options.minConfidence !== undefined ? { minConfidence: options.minConfidence } : {}),
  };
}

async function maybeEscalate(
  activeDoc: ExtractedDocument,
  verification: MathVerificationResult,
  quarantined: boolean,
  options: PipelineOptions,
): Promise<{ document: ExtractedDocument; verification: MathVerificationResult; attempts: readonly EscalationAttempt[] }> {
  if (options.escalation === undefined || verification.flags.length === 0) {
    return { document: activeDoc, verification, attempts: [] };
  }
  return escalateFlaggedRows(activeDoc, verification, options.escalation, {
    quarantined,
    ...buildVerifyOpts(options),
    ...(options.airgap !== undefined ? { airgap: options.airgap } : {}),
    ...(options.now !== undefined ? { now: options.now } : {}),
    ...(options.fetchImpl !== undefined ? { fetchImpl: options.fetchImpl } : {}),
  });
}

/**
 * Runs the deterministic sanitize -> verify -> selective escalate -> emit .xlsx
 * pipeline over an already-parsed ExtractedDocument.
 */
export async function runPipeline(
  document: ExtractedDocument,
  options: PipelineOptions = {},
): Promise<PipelineResult> {
  const createdAt = (options.now ?? (() => new Date()))().toISOString();
  const inputSha256 = sha256Hex(JSON.stringify(document));

  const sanitizer = sanitizeUntrustedDocument(document);
  const initialVerification = verifyDocumentMath(sanitizer.document, buildVerifyOpts(options));
  const esc = await maybeEscalate(sanitizer.document, initialVerification, sanitizer.quarantined, options);

  const prelimAudit: AuditTrail = {
    inputSha256,
    outputSha256: "",
    sourceName: esc.document.sourceName,
    sanitizerClean: sanitizer.clean,
    quarantined: sanitizer.quarantined,
    findingCount: sanitizer.findings.length,
    airgapSummary: summarizeAirgapPolicy(options.airgap),
    fidelityScore: esc.verification.fidelityScore,
    escalations: esc.attempts,
    createdAt,
  };
  const workbook = emitXlsxWorkbook(esc.document, esc.verification, prelimAudit);
  const audit: AuditTrail = { ...prelimAudit, outputSha256: workbook.sha256 };

  return {
    document: esc.document,
    sanitizer,
    verification: esc.verification,
    escalations: esc.attempts,
    workbook,
    audit,
  };
}

async function parseFileBytes(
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

function parseBuiltInTableBytes(rawBytes: Uint8Array, fileName: string, ext: string): ExtractedDocument {
  if (ext !== ".json" && ext !== ".csv" && ext !== ".tsv") {
    throw new Error(`Unsupported input format "${ext || "(none)"}". ${getUnsupportedInputHint(ext)}`);
  }
  assertSupportedTableBytes(rawBytes, fileName);
  const text = new TextDecoder("utf-8").decode(rawBytes);
  if (ext === ".json") return parseJsonDocument(text, fileName);
  return parseCsvTables(text, fileName, ext === ".tsv" ? "\t" : ",");
}

function assertDocumentHasRows(doc: ExtractedDocument): void {
  if (!doc.tables.some((table) => table.rows.length > 0)) {
    throw new Error(`Input file "${doc.sourceName}" contains no extractable table rows.`);
  }
}

function defaultOutputName(inputFileName: string): string {
  const stem = path.basename(inputFileName, path.extname(inputFileName)) || "workbook";
  return `${stem}.xlsx`;
}

const NOFOLLOW_FLAG = (fsConstants as { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0;
const READ_OPEN_FLAGS = fsConstants.O_RDONLY | NOFOLLOW_FLAG;

function assertValidMaxInputBytes(value: number): number {
  if (!Number.isFinite(value) || value < 1) {
    throw new RangeError(`maxInputBytes must be a finite positive number (got ${String(value)}).`);
  }
  return Math.floor(value);
}

async function readDescriptorBounded(filePath: string, maxBytes: number): Promise<Uint8Array> {
  const fh = await fs.open(filePath, READ_OPEN_FLAGS);
  try {
    const stat = await fh.stat();
    if (!stat.isFile()) {
      throw new Error("Input path is not a regular file.");
    }
    if (stat.size > maxBytes) {
      throw new Error(`Input file exceeds airgap maxInputBytes (${maxBytes}).`);
    }
    const buf = Buffer.allocUnsafe(stat.size);
    const { bytesRead } = await fh.read(buf, 0, stat.size, 0);
    if (bytesRead !== stat.size) {
      throw new Error(`Incomplete read of input file (${bytesRead} of ${stat.size} bytes).`);
    }
    return new Uint8Array(buf.subarray(0, bytesRead));
  } finally {
    await fh.close();
  }
}

async function writeOutputAtomic(targetPath: string, data: Uint8Array): Promise<void> {
  const tmpPath = `${targetPath}.${String(process.pid)}.${crypto.randomUUID()}.tmp`;
  try {
    const fh = await fs.open(tmpPath, "wx", 0o600);
    try {
      await fh.writeFile(data);
      await fh.sync();
    } finally {
      await fh.close();
    }
    await fs.rename(tmpPath, targetPath);
  } catch (err) {
    await fs.rm(tmpPath, { force: true });
    throw err;
  }
}

async function readAirgappedInput(inputFile: string, airgap: AirgapPolicy): Promise<{ bytes: Uint8Array; baseName: string }> {
  const maxBytes = assertValidMaxInputBytes(airgap.maxInputBytes ?? DEFAULT_MAX_INPUT_BYTES);
  const dirCheck = await validateAirgapDirectories(airgap);
  if (!dirCheck.allowed) {
    throw new Error(dirCheck.reason ?? "Invalid airgap directories.");
  }
  const inCheck = await resolveContainedPath(airgap.intakeDir, inputFile, "read");
  if (!inCheck.allowed || inCheck.resolvedPath === undefined) {
    throw new Error(inCheck.reason ?? "Input path denied by airgap policy.");
  }
  const bytes = await readDescriptorBounded(inCheck.resolvedPath, maxBytes);
  return { bytes, baseName: path.basename(inCheck.resolvedPath) };
}

/**
 * Reads an untrusted file strictly inside airgap.intakeDir, runs the full
 * pipeline, and writes the emitted .xlsx strictly inside airgap.outputDir.
 */
export async function convertFileInAirgap(
  inputFile: string,
  options: PipelineOptions & { readonly airgap: AirgapPolicy },
): Promise<PipelineResult> {
  const { bytes, baseName } = await readAirgappedInput(inputFile, options.airgap);
  const parsed = await parseFileBytes(bytes, baseName, options);
  const ext = path.extname(baseName).toLowerCase();
  if (options.extractor === undefined || !options.extractor.supports(ext)) {
    assertDocumentHasRows(parsed);
  }
  const result = await runPipeline(parsed, options);

  const outFileName = options.outputFileName ?? defaultOutputName(baseName);
  const outCheck = await resolveContainedPath(options.airgap.outputDir, outFileName, "write");
  if (!outCheck.allowed || outCheck.resolvedPath === undefined) {
    throw new Error(outCheck.reason ?? "Output path denied by airgap policy.");
  }
  await writeOutputAtomic(outCheck.resolvedPath, result.workbook.buffer);
  return { ...result, outputPath: outCheck.resolvedPath };
}
