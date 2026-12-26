/**
 * CLI verify-command intake, sanitization, tax/bank prep, and math checks.
 *
 * @packageDocumentation
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { reconcileBankStatement } from "./bankReconcile.js";
import { assertSupportedTableBytes } from "./csvRecords.js";
import { prepareFinancialDocument } from "./documentPrep.js";
import { getUnsupportedInputHint, parseJsonDocument } from "./parser.js";
import { parseTableOrStatement } from "./textIntake.js";
import { applyReconciliationGate, assertReconciliationAllowsEmit } from "./reconcileGate.js";
import { sanitizeUntrustedDocument } from "./sanitizer.js";
import { verifyDocumentMath } from "./verifier.js";
import type { CliIo, CliResult, DocumentSanitizeResult, ExtractedDocument, MathVerificationResult, PipelineResult } from "./types.js";

async function loadDocumentForVerify(filePath: string): Promise<ExtractedDocument> {
  const ext = path.extname(filePath).toLowerCase();
  const base = path.basename(filePath);
  if (ext !== ".json" && ext !== ".csv" && ext !== ".tsv") {
    throw new Error(`Unsupported input format "${ext || "(none)"}". ${getUnsupportedInputHint(ext)}`);
  }
  const bytes = new Uint8Array(await fs.readFile(filePath));
  assertSupportedTableBytes(bytes, filePath);
  const text = new TextDecoder("utf-8").decode(bytes);
  return ext === ".json" ? parseJsonDocument(text, base) : parseTableOrStatement(text, base, ext === ".tsv" ? "\t" : ",");
}

interface VerifyOutputData {
  readonly sourceName: string;
  readonly sanitizer: DocumentSanitizeResult;
  readonly verification: MathVerificationResult;
  readonly asJson: boolean;
  readonly reconciliation: PipelineResult["reconciliation"];
  readonly taxForm: PipelineResult["taxForm"];
}

function printVerifyOutput(data: VerifyOutputData, io: CliIo): void {
  const { sourceName, sanitizer, verification, asJson } = data;
  if (asJson) {
    io.stdout(JSON.stringify({
      sourceName,
      sanitizerClean: sanitizer.clean,
      quarantined: sanitizer.quarantined,
      sanitizerFindings: sanitizer.findings.length,
      fidelityScore: verification.fidelityScore,
      passed: verification.passed,
      flags: verification.flags,
      reconciliation: data.reconciliation,
      taxForm: data.taxForm,
    }) + "\n");
    return;
  }
  io.stdout(
    `Verified ${sourceName}: fidelity=${verification.fidelityScore}/100, passed=${verification.passed}, quarantined=${sanitizer.quarantined}, flags=${verification.flags.length}\n`,
  );
}

function resolveStrictExit(strict: boolean, quarantined: boolean, passed: boolean): number {
  return strict && (quarantined || !passed) ? 1 : 0;
}

/** Options for the CLI verify command. */
export interface VerifyFileOptions {
  readonly asJson: boolean;
  readonly strict: boolean;
  readonly allowReconciliationMismatch: boolean;
}

/** Runs sanitize -> prepare -> verify -> reconcile for the CLI `verify` command. */
export async function runVerifyFile(
  filePath: string,
  io: CliIo,
  options: VerifyFileOptions,
): Promise<CliResult> {
  try {
    const doc = await loadDocumentForVerify(filePath);
    const sanitizer = sanitizeUntrustedDocument(doc);
    const prepared = prepareFinancialDocument(sanitizer.document);
    const reconciliation = reconcileBankStatement(prepared.document);
    const verification = applyReconciliationGate(verifyDocumentMath(prepared.document), reconciliation);
    assertReconciliationAllowsEmit(reconciliation, options.allowReconciliationMismatch, prepared.document);
    printVerifyOutput({
      sourceName: doc.sourceName,
      sanitizer,
      verification,
      asJson: options.asJson,
      reconciliation,
      taxForm: prepared.taxForm,
    }, io);
    return { exitCode: resolveStrictExit(options.strict, sanitizer.quarantined, verification.passed) };
  } catch (err) {
    io.stderr(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    return { exitCode: 1 };
  }
}
