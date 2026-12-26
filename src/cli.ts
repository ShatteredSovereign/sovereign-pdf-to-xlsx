/**
 * CLI command dispatcher for sovereign-pdf-to-xlsx.
 *
 * Subcommands: convert, verify, check-update, update, feedback, --help, --version.
 *
 * @packageDocumentation
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { handleUpdateCommand } from "./updateCommand.js";
import { PACKAGE_NAME, PACKAGE_VERSION, REPO_URL } from "./constants.js";
import { buildFeedbackUrl } from "./feedback.js";
import { assertSupportedTableBytes } from "./csvRecords.js";
import { getUnsupportedInputHint, parseCsvTables, parseJsonDocument } from "./parser.js";
import { convertFileInAirgap } from "./pipeline.js";
import { sanitizeUntrustedDocument } from "./sanitizer.js";
import { verifyDocumentMath } from "./verifier.js";
import type { CliIo, CliResult, DocumentSanitizeResult, ExtractedDocument, MathVerificationResult, PipelineResult } from "./types.js";

interface ParsedFlags {
  readonly positionals: readonly string[];
  readonly values: ReadonlyMap<string, string>;
  readonly booleans: ReadonlySet<string>;
  readonly error?: string;
}

const VALUE_FLAGS: ReadonlySet<string> = new Set([
  "--intake-dir",
  "--output-dir",
  "--out",
  "--title",
  "--summary",
  "--logs",
]);

interface ArgParseState {
  readonly positionals: string[];
  readonly values: Map<string, string>;
  readonly booleans: Set<string>;
  error?: string;
}

function consumeArgToken(argv: readonly string[], idx: number, st: ArgParseState): number {
  const token = argv[idx] ?? "";
  if (VALUE_FLAGS.has(token)) {
    const next = argv[idx + 1];
    if (next === undefined || next.startsWith("--")) {
      st.error = `Missing value for ${token}.`;
      return idx;
    }
    st.values.set(token, next);
    return idx + 1;
  }
  if (token.startsWith("--") || token === "-h" || token === "-v") {
    st.booleans.add(token);
  } else {
    st.positionals.push(token);
  }
  return idx;
}

function parseArgs(argv: readonly string[]): ParsedFlags {
  const st: ArgParseState = { positionals: [], values: new Map(), booleans: new Set() };
  for (let i = 0; i < argv.length; i += 1) {
    i = consumeArgToken(argv, i, st);
  }
  return st.error === undefined ? st : { ...st, error: st.error };
}

const CONVERT_FLAGS: ReadonlySet<string> = new Set(["--intake-dir", "--output-dir", "--out", "--local-only", "--strict", "--json", "--help", "-h"]);
const VERIFY_FLAGS: ReadonlySet<string> = new Set(["--strict", "--json", "--help", "-h"]);
const FEEDBACK_FLAGS: ReadonlySet<string> = new Set(["--bug", "--feature", "--title", "--summary", "--logs", "--json", "--help", "-h"]);

function unknownFlagError(flags: ParsedFlags, allowed: ReadonlySet<string>, command: string): string | undefined {
  if (flags.error !== undefined) {
    return flags.error;
  }
  for (const flag of [...flags.booleans, ...flags.values.keys()]) {
    if (!allowed.has(flag)) {
      return `Unknown option for ${command}: ${flag}`;
    }
  }
  return undefined;
}

function wantsHelp(flags: ParsedFlags): boolean {
  return flags.booleans.has("--help") || flags.booleans.has("-h");
}

function rejectInvalidFlags(
  flags: ParsedFlags,
  allowed: ReadonlySet<string>,
  command: string,
  io: CliIo,
): CliResult | undefined {
  if (wantsHelp(flags)) {
    io.stdout(formatHelp(io));
    return { exitCode: 0 };
  }
  const flagErr = unknownFlagError(flags, allowed, command);
  if (flagErr !== undefined) {
    io.stderr(`${flagErr}\n`);
    return { exitCode: 2 };
  }
  return undefined;
}

function formatHelp(io: CliIo): string {
  const lines = [
    `${PACKAGE_NAME} v${PACKAGE_VERSION}`,
    "",
    "Deterministic financial table harness: sanitize -> verify -> escalate -> emit .xlsx",
    "",
    "Usage:",
    `  ${PACKAGE_NAME} convert <file> --intake-dir <dir> --output-dir <dir> [--out <name.xlsx>] [--local-only] [--strict] [--json]`,
    `  ${PACKAGE_NAME} verify <file> [--strict] [--json]`,
    `  ${PACKAGE_NAME} check-update [--apply] [--dry-run] [--json]`,
    `  ${PACKAGE_NAME} update [--dry-run] [--json]`,
    `  ${PACKAGE_NAME} feedback [--bug | --feature] [--title <text>] [--summary <text>] [--logs <text>] [--json]`,
    "",
    "Options:",
    "  --help, -h       Show help",
    "  --version, -v    Show version",
    "  --json           Output machine-readable JSON",
    "  --strict         Exit non-zero if quarantined or any math error flag exists",
  ];
  if (io.isTty && !io.isCi) {
    lines.push(
      "",
      `Star on GitHub: ${REPO_URL}`,
      `Send Feedback:  ${REPO_URL}/issues/new/choose`,
    );
  }
  return lines.join("\n") + "\n";
}

function printConvertOutput(result: PipelineResult, asJson: boolean, io: CliIo): void {
  if (asJson) {
    io.stdout(JSON.stringify({
      outputPath: result.outputPath,
      outputSha256: result.workbook.sha256,
      fidelityScore: result.verification.fidelityScore,
      passed: result.verification.passed,
      quarantined: result.sanitizer.quarantined,
      flagCount: result.verification.flags.length,
      sanitizerFindings: result.sanitizer.findings.length,
    }) + "\n");
    return;
  }
  io.stdout(
    `Emitted ${result.outputPath} (fidelity=${result.verification.fidelityScore}/100, flags=${result.verification.flags.length}, quarantined=${result.sanitizer.quarantined})\n`,
  );
}

function resolveStrictExit(flags: ParsedFlags, quarantined: boolean, passed: boolean): number {
  const strict = flags.booleans.has("--strict");
  return strict && (quarantined || !passed) ? 1 : 0;
}

async function handleConvert(flags: ParsedFlags, io: CliIo): Promise<CliResult> {
  const rejected = rejectInvalidFlags(flags, CONVERT_FLAGS, "convert", io);
  if (rejected !== undefined) {
    return rejected;
  }
  const inputFile = flags.positionals[0];
  const intakeDir = flags.values.get("--intake-dir");
  const outputDir = flags.values.get("--output-dir");
  if (inputFile === undefined || intakeDir === undefined || outputDir === undefined) {
    io.stderr("Usage: sovereign-pdf-to-xlsx convert <file> --intake-dir <dir> --output-dir <dir>\n");
    return { exitCode: 2 };
  }
  const outName = flags.values.get("--out");
  try {
    const result = await convertFileInAirgap(inputFile, {
      airgap: { intakeDir, outputDir, localOnly: flags.booleans.has("--local-only") },
      ...(outName !== undefined ? { outputFileName: outName } : {}),
    });
    printConvertOutput(result, flags.booleans.has("--json"), io);
    return { exitCode: resolveStrictExit(flags, result.sanitizer.quarantined, result.verification.passed) };
  } catch (err) {
    io.stderr(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    return { exitCode: 1 };
  }
}

async function loadDocumentForVerify(filePath: string): Promise<ExtractedDocument> {
  const ext = path.extname(filePath).toLowerCase();
  const base = path.basename(filePath);
  if (ext !== ".json" && ext !== ".csv" && ext !== ".tsv") {
    throw new Error(`Unsupported input format "${ext || "(none)"}". ${getUnsupportedInputHint(ext)}`);
  }
  const bytes = new Uint8Array(await fs.readFile(filePath));
  assertSupportedTableBytes(bytes, filePath);
  const text = new TextDecoder("utf-8").decode(bytes);
  return ext === ".json" ? parseJsonDocument(text, base) : parseCsvTables(text, base, ext === ".tsv" ? "\t" : ",");
}

interface VerifyOutputData {
  readonly sourceName: string;
  readonly sanitizer: DocumentSanitizeResult;
  readonly verification: MathVerificationResult;
  readonly asJson: boolean;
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
    }) + "\n");
    return;
  }
  io.stdout(
    `Verified ${sourceName}: fidelity=${verification.fidelityScore}/100, passed=${verification.passed}, quarantined=${sanitizer.quarantined}, flags=${verification.flags.length}\n`,
  );
}

async function handleVerify(flags: ParsedFlags, io: CliIo): Promise<CliResult> {
  const rejected = rejectInvalidFlags(flags, VERIFY_FLAGS, "verify", io);
  if (rejected !== undefined) {
    return rejected;
  }
  const filePath = flags.positionals[0];
  if (filePath === undefined) {
    io.stderr("Usage: sovereign-pdf-to-xlsx verify <file> [--strict] [--json]\n");
    return { exitCode: 2 };
  }
  try {
    const doc = await loadDocumentForVerify(filePath);
    const sanitizer = sanitizeUntrustedDocument(doc);
    const verification = verifyDocumentMath(sanitizer.document);
    printVerifyOutput({ sourceName: doc.sourceName, sanitizer, verification, asJson: flags.booleans.has("--json") }, io);
    return { exitCode: resolveStrictExit(flags, sanitizer.quarantined, verification.passed) };
  } catch (err) {
    io.stderr(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    return { exitCode: 1 };
  }
}

function handleFeedback(flags: ParsedFlags, io: CliIo): CliResult {
  const rejected = rejectInvalidFlags(flags, FEEDBACK_FLAGS, "feedback", io);
  if (rejected !== undefined) {
    return rejected;
  }
  const isFeature = flags.booleans.has("--feature");
  const title = flags.values.get("--title");
  const summary = flags.values.get("--summary");
  const logs = flags.values.get("--logs");
  const url = buildFeedbackUrl({
    type: isFeature ? "feature" : "bug",
    ...(title !== undefined ? { title } : {}),
    ...(summary !== undefined ? { summary } : {}),
    ...(logs !== undefined ? { logs } : {}),
  });
  if (flags.booleans.has("--json")) {
    io.stdout(JSON.stringify({ url, repoUrl: REPO_URL }) + "\n");
  } else {
    io.stdout(`Open redacted feedback form:\n${url}\nStar on GitHub: ${REPO_URL}\n`);
  }
  return { exitCode: 0 };
}

type CommandHandler = (flags: ParsedFlags, io: CliIo) => Promise<CliResult> | CliResult;

const COMMAND_HANDLERS: ReadonlyMap<string, CommandHandler> = new Map<string, CommandHandler>([
  ["convert", handleConvert],
  ["verify", handleVerify],
  ["feedback", handleFeedback],
]);

function isHelpCmd(cmd: string | undefined): boolean {
  return cmd === undefined || cmd === "--help" || cmd === "-h" || cmd === "help";
}

/**
 * Runs the sovereign-pdf-to-xlsx CLI with injectable I/O streams.
 */
export async function runCli(argv: readonly string[], io: CliIo): Promise<CliResult> {
  const cmd = argv[0];
  if (isHelpCmd(cmd)) {
    io.stdout(formatHelp(io));
    return { exitCode: 0 };
  }
  if (cmd === "--version" || cmd === "-v") {
    io.stdout(`${PACKAGE_VERSION}\n`);
    return { exitCode: 0 };
  }
  if (cmd === "check-update" || cmd === "update") {
    return handleUpdateCommand(cmd, argv.slice(1), io);
  }
  const handler = COMMAND_HANDLERS.get(cmd ?? "");
  if (handler === undefined) {
    io.stderr(`Unknown command: "${cmd}". Run "${PACKAGE_NAME} --help" for usage.\n`);
    return { exitCode: 2 };
  }
  return handler(parseArgs(argv.slice(1)), io);
}
