/**
 * Public library exports for sovereign-pdf-to-xlsx.
 *
 * @packageDocumentation
 */
export type {
  AirgapPolicy,
  AirgapValidationResult,
  AuditTrail,
  BoundingBox,
  CellKind,
  CheckUpdateResult,
  Citation,
  CliIo,
  CliResult,
  CustomEscalationAdapter,
  DocumentSanitizeResult,
  EscalationAttempt,
  EscalationConfig,
  EscalationCorrection,
  EscalationProviderKind,
  EscalationRequest,
  EscalationStatus,
  ExtractedDocument,
  ExtractedRow,
  ExtractedTable,
  ExtractorAdapter,
  FeedbackOptions,
  FinancialDocumentType,
  FindingSeverity,
  MathVerificationResult,
  PipelineOptions,
  PipelineResult,
  ReviewFlag,
  SanitizerFinding,
  SanitizerResult,
  TableCell,
  WorkbookEmitResult,
} from "./types.js";
export {
  BLOCKED_SSRF_HOSTS,
  DEFAULT_MAX_INPUT_BYTES,
  DEFAULT_MAX_RESPONSE_BYTES,
  DEFAULT_MIN_CONFIDENCE,
  DEFAULT_PENNY_TOLERANCE,
  DEFAULT_TIMEOUT_MS,
  ERROR_FLAG_PENALTY,
  FORBIDDEN_KEYS,
  FORMULA_TRIGGER_CHARS,
  GENERIC_INTAKE_HINT,
  LOOPBACK_HOSTS,
  MAX_FIDELITY_SCORE,
  PACKAGE_NAME,
  PACKAGE_VERSION,
  PROMPT_INJECTION_PHRASES,
  REPO_URL,
  SIBLING_HINTS,
  WARNING_FLAG_PENALTY,
} from "./constants.js";
export {
  neutralizeSpreadsheetFormula,
  sanitizeUntrustedDocument,
  scanUntrustedText,
} from "./sanitizer.js";
export {
  resolveContainedPath,
  summarizeAirgapPolicy,
  validateAirgapDirectories,
  validateInferenceEndpoint,
} from "./airgap.js";
export { assertSupportedTableBytes } from "./csvRecords.js";
export {
  getUnsupportedInputHint,
  normalizeIsoDate,
  normalizeMoney,
  parseCsvTables,
  parseJsonDocument,
} from "./parser.js";
export { verifyDocumentMath } from "./verifier.js";
export type { VerifyMathOptions } from "./verifier.js";
export { postBoundedJson } from "./httpClient.js";
export type { BoundedHttpRequest, BoundedHttpResponse } from "./httpClient.js";
export { escalateFlaggedRows, parseEscalationCorrection } from "./escalation.js";
export type { EscalateRowsOptions, EscalationRunResult } from "./escalation.js";
export { computeCrc32, createZipBuffer, readZipEntries } from "./zipWriter.js";
export type { ZipEntryInput } from "./zipWriter.js";
export { colIndexToLetter, emitXlsxWorkbook } from "./xlsxWriter.js";
export { convertFileInAirgap, runPipeline } from "./pipeline.js";
export {
  addCents,
  centsToDollars,
  formatCents,
  isSafeCents,
  numberToCents,
  parseMoneyToCents,
  subCents,
} from "./moneyCents.js";
export { parseBankStatementText, looksLikeBankStatementText } from "./bankParse.js";
export { stitchBankStatementDocument } from "./bankStitch.js";
export { reconcileBankStatement, reconcileBankStatementTable } from "./bankReconcile.js";
export type { BankReconciliation, DuplicateTransaction, PeriodTieOut, RunningBalanceCheck } from "./bankTypes.js";
export { parseTableOrStatement } from "./textIntake.js";
export { RECONCILIATION_MISMATCH } from "./bankReconcile.js";
export { prepareFinancialDocument } from "./documentPrep.js";
export { parseTaxForm, taxFormToDocument } from "./taxForms.js";
export { detectTaxFormKind } from "./taxDetect.js";
export { isValidEin, isValidSsn, maskEinValue, maskSsnValue } from "./tinMask.js";
export type {
  MaskedTin,
  ParsedTaxForm,
  Tax1099BLot,
  Tax1099BSummary,
  TaxFormBox,
  TaxFormFlag,
  TaxFormKind,
} from "./taxTypes.js";
export { INVALID_CALENDAR_DATE } from "./calendarDates.js";
export { RECONCILIATION_INCOMPLETE } from "./reconcileGate.js";
export { checkUpdate, compareSemver, isNewerVersion } from "./checkUpdate.js";
export type { CheckUpdateOptions } from "./checkUpdate.js";
export { parseChangelogMarkdown, parseGitHubReleases, normalizeVersion } from "./changelogParse.js";
export type { ChangelogGroup, ChangelogRelease, GitHubReleaseLike } from "./changelogParse.js";
export { changelogDeltaHasNotes, computeChangelogDelta } from "./changelogDelta.js";
export type { ChangelogDelta } from "./changelogDelta.js";
export { formatChangelogDelta } from "./changelogFormat.js";
export type { ChangelogDeltaFormat, FormatChangelogDeltaOptions } from "./changelogFormat.js";
export { readLocalChangelogMarkdown } from "./changelogLoad.js";
export {
  isVaultPath,
  markVersionSeen,
  readLastSeenVersion,
  resolveWhatsNewStatePath,
  shouldShowWhatsNew,
} from "./whatsNewState.js";
export type { WhatsNewStateFile } from "./whatsNewState.js";
export { handleWhatsNewCommand } from "./whatsNewCommand.js";
export { buildFeedbackUrl, NEW_ISSUE_URL, redactText } from "./feedback.js";
export {
  BUILD_AGE_HINT_DAYS,
  TOOL_RELEASE_DATE,
  buildAgeDays,
  buildAgeHintLine,
  isAgeHintSuppressed,
  parseIsoDateUtc,
} from "./updateNotice.js";
export type { BuildAgeHintInput } from "./updateNotice.js";
export {
  applyUpdate,
  classifyInstallPath,
  detectInstallMode,
  detectLocalPackageManager,
  isGlobalInstall,
  spawnTarget,
  upgradeCommandFor,
} from "./selfUpdate.js";
export type {
  ApplyUpdateOptions,
  CommandRunner,
  InstallDetectInput,
  InstallMode,
  PackageManager,
  UpdateOutcome,
} from "./selfUpdate.js";
export { handleUpdateCommand } from "./updateCommand.js";
