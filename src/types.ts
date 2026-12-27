/**
 * Public TypeScript contracts for sovereign-pdf-to-xlsx.
 *
 * @packageDocumentation
 */
import type { BankReconciliation } from "./bankTypes.js";
import type { ParsedTaxForm } from "./taxTypes.js";

/** Bounding box coordinates on an extracted source page. */
export interface BoundingBox {
  /** Left coordinate. */
  readonly x: number;
  /** Top coordinate. */
  readonly y: number;
  /** Width of the region. */
  readonly width: number;
  /** Height of the region. */
  readonly height: number;
  /** Optional unit label (e.g., "pt", "px", "norm"). */
  readonly unit?: string;
}

/** Page and bounding-box citation back to the source document. */
export interface Citation {
  /** 1-based page number. */
  readonly page: number;
  /** Optional bounding box on that page. */
  readonly bbox?: BoundingBox;
  /** Optional source file name. */
  readonly sourceFile?: string;
  /** Optional extractor name that produced this citation. */
  readonly extractor?: string;
}

/** Value kind of a table cell. */
export type CellKind = "text" | "number" | "date" | "empty";

/** A single extracted table cell. */
export interface TableCell {
  /** Raw extracted string value. */
  readonly raw: string;
  /** Parsed typed value when applicable. */
  readonly value?: string | number | null;
  /** Cell data kind. */
  readonly type?: CellKind;
  /** Optional source citation. */
  readonly citation?: Citation;
  /** Optional extraction confidence score in [0, 1]. */
  readonly confidence?: number;
}

/** A single extracted row inside a financial table. */
export interface ExtractedRow {
  /** 0-based row index within the table. */
  readonly rowIndex: number;
  /** Ordered cell values matching table headers. */
  readonly cells: readonly TableCell[];
  /** Optional row-level source citation. */
  readonly citation?: Citation;
  /** Optional row-level extraction confidence in [0, 1]. */
  readonly confidence?: number;
  /** Normalized ISO date (YYYY-MM-DD) when present. */
  readonly date?: string;
  /** Row description or memo text. */
  readonly description?: string;
  /** Line-item quantity when present. */
  readonly quantity?: number;
  /** Line-item unit rate when present. */
  readonly rate?: number;
  /** Signed transaction or line-item amount. */
  readonly amount?: number;
  /** Debit column value when present. */
  readonly debit?: number;
  /** Credit column value when present. */
  readonly credit?: number;
  /** Running balance after this row when present. */
  readonly balance?: number;
  /** True when the row is a PENDING or memo item excluded from posted tie-out. */
  readonly pending?: boolean;
}

/** Financial document classification. */
export type FinancialDocumentType =
  | "bank_statement"
  | "invoice"
  | "receipt"
  | "trial_balance"
  | "schedule"
  | "generic";

/** An extracted financial table with optional balance and total invariants. */
export interface ExtractedTable {
  /** Stable identifier for this table within the document. */
  readonly id: string;
  /** Human-readable table title. */
  readonly title: string;
  /** Financial document type. */
  readonly documentType?: FinancialDocumentType;
  /** ISO currency code (e.g., "USD"). */
  readonly currency?: string;
  /** Ordered column headers. */
  readonly headers: readonly string[];
  /** Ordered data rows. */
  readonly rows: readonly ExtractedRow[];
  /** Stated opening balance before row 0 when present. */
  readonly openingBalance?: number;
  /** Stated closing balance after the final row when present. */
  readonly closingBalance?: number;
  /** Stated column totals keyed by header name. */
  readonly statedColumnTotals?: Readonly<Record<string, number>>;
  /** Optional table-level source citation. */
  readonly citation?: Citation;
}

/** Normalized extracted document contract compatible with Sovereign extractors. */
export interface ExtractedDocument {
  /** Original source file name (basename, never full local path). */
  readonly sourceName: string;
  /** Optional extractor identifier (e.g., "sovereign-pdf-extract"). */
  readonly extractor?: string;
  /** Optional page count from source document. */
  readonly pageCount?: number;
  /** Extracted financial tables. */
  readonly tables: readonly ExtractedTable[];
  /** Optional full extracted text for sanitization scanning. */
  readonly rawText?: string;
}

/** Severity level for sanitizer and review findings. */
export type FindingSeverity = "warning" | "error";

/** A single deterministic sanitizer finding. */
export interface SanitizerFinding {
  /** Stable finding code. */
  readonly code: string;
  /** Severity level. */
  readonly severity: FindingSeverity;
  /** Human-readable explanation. */
  readonly message: string;
  /** Character offset in the scanned text. */
  readonly offset: number;
  /** Short safe excerpt or codepoint summary. */
  readonly sample: string;
  /** Optional logical location (e.g., table/row/cell). */
  readonly location?: string;
}

/** Result of scanning and sanitizing a single untrusted string. */
export interface SanitizerResult {
  /** True when zero findings were detected. */
  readonly clean: boolean;
  /** True when any error-severity finding triggered quarantine. */
  readonly quarantined: boolean;
  /** Sanitized output text with invisible/bidi/tag characters removed. */
  readonly sanitizedText: string;
  /** Ordered list of findings. */
  readonly findings: readonly SanitizerFinding[];
  /** Total number of unsafe characters stripped. */
  readonly removedCount: number;
}

/** Result of sanitizing an entire extracted document. */
export interface DocumentSanitizeResult {
  /** True when zero findings were detected across the document. */
  readonly clean: boolean;
  /** True when any error-severity finding triggered quarantine. */
  readonly quarantined: boolean;
  /** Sanitized clone of the extracted document. */
  readonly document: ExtractedDocument;
  /** All findings collected across document text, headers, and cells. */
  readonly findings: readonly SanitizerFinding[];
  /** Total number of unsafe characters stripped. */
  readonly removedCount: number;
}

/** Least-privilege filesystem and network airgap policy. */
export interface AirgapPolicy {
  /** Read-only intake directory for untrusted source files. */
  readonly intakeDir: string;
  /** Write-only staging/output directory for generated .xlsx workbooks. */
  readonly outputDir: string;
  /** When true, only loopback inference endpoints (127.0.0.1/localhost/::1) are allowed. */
  readonly localOnly?: boolean;
  /** Optional single user-configured HTTPS BYOK inference endpoint URL. */
  readonly allowedByokEndpoint?: string;
  /** Maximum accepted input file size in bytes. */
  readonly maxInputBytes?: number;
  /** Maximum accepted inference HTTP response size in bytes. */
  readonly maxResponseBytes?: number;
  /** Maximum outbound HTTP timeout in milliseconds. */
  readonly timeoutMs?: number;
}

/** Result of checking a filesystem path or URL against an airgap policy. */
export interface AirgapValidationResult {
  /** Whether access is permitted. */
  readonly allowed: boolean;
  /** Canonical resolved filesystem path when allowed. */
  readonly resolvedPath?: string;
  /** Canonical normalized URL when allowed. */
  readonly normalizedUrl?: string;
  /** Denial reason when allowed is false. */
  readonly reason?: string;
}

/** Structured financial verification or review flag. */
export interface ReviewFlag {
  /** Unique flag identifier within the run. */
  readonly id: string;
  /** Stable machine-readable flag code. */
  readonly code: string;
  /** Severity level. */
  readonly severity: FindingSeverity;
  /** Table identifier where the flag occurred. */
  readonly tableId: string;
  /** Optional 0-based row index. */
  readonly rowIndex?: number;
  /** Optional column header name. */
  readonly column?: string;
  /** Human-readable explanation. */
  readonly message: string;
  /** Expected value when comparing math invariants. */
  readonly expected?: number;
  /** Actual extracted value when comparing math invariants. */
  readonly actual?: number;
  /** Signed discrepancy (actual - expected). */
  readonly discrepancy?: number;
  /** Optional source citation. */
  readonly citation?: Citation;
  /** Whether this flag was escalated to a model. */
  readonly escalated?: boolean;
  /** Whether escalation resolved this flag after re-verification. */
  readonly resolved?: boolean;
}

/** Output of deterministic financial math and invariant verification. */
export interface MathVerificationResult {
  /** Deterministic fidelity score in [0, 100]. */
  readonly fidelityScore: number;
  /** True when zero error-severity math flags exist. */
  readonly passed: boolean;
  /** Ordered review flags. */
  readonly flags: readonly ReviewFlag[];
  /** Number of rows verified. */
  readonly checkedRows: number;
  /** Number of running/closing balance checks executed. */
  readonly checkedBalances: number;
  /** Number of column total checks executed. */
  readonly checkedTotals: number;
  /** Number of line-item (qty * rate === amount) checks executed. */
  readonly checkedLineItems: number;
}

/** Supported escalation inference provider kinds. */
export type EscalationProviderKind =
  | "openai-compatible"
  | "xai"
  | "anthropic"
  | "gemini"
  | "ollama"
  | "custom";

/** Minimal row-scoped payload sent to an escalation adapter. */
export interface EscalationRequest {
  /** Table identifier. */
  readonly tableId: string;
  /** 0-based row index. */
  readonly rowIndex: number;
  /** Review flag that triggered escalation. */
  readonly flag: ReviewFlag;
  /** Current extracted row data. */
  readonly row: ExtractedRow;
  /** Column headers for context. */
  readonly contextHeaders: readonly string[];
  /** Optional source citation. */
  readonly citation?: Citation;
}

/** Strict structured correction returned by an escalation model. */
export interface EscalationCorrection {
  /** 0-based row index being corrected. */
  readonly rowIndex: number;
  /** Proposed numeric/date/description field overrides. */
  readonly fields: {
    readonly date?: string;
    readonly description?: string;
    readonly quantity?: number;
    readonly rate?: number;
    readonly amount?: number;
    readonly debit?: number;
    readonly credit?: number;
    readonly balance?: number;
  };
  /** Model-reported confidence in [0, 1]. */
  readonly confidence: number;
  /** Brief explanation of the proposed correction. */
  readonly rationale: string;
}

/** Custom escalation adapter callback. */
export type CustomEscalationAdapter = (
  request: EscalationRequest,
) => Promise<EscalationCorrection | null>;

/** Configuration for provider-agnostic selective row escalation. */
export interface EscalationConfig {
  /** Provider kind. */
  readonly provider: EscalationProviderKind;
  /** Target inference endpoint URL (validated against AirgapPolicy). */
  readonly endpoint: string;
  /** Model identifier. */
  readonly model: string;
  /** Explicit BYOK API key (never read from process.env). */
  readonly apiKey?: string;
  /** Request timeout in milliseconds. */
  readonly timeoutMs?: number;
  /** Maximum response body size in bytes. */
  readonly maxResponseBytes?: number;
  /** Custom adapter function when provider is "custom". */
  readonly customAdapter?: CustomEscalationAdapter;
  /** Explicit human-reviewed override to allow escalation on quarantined documents. */
  readonly allowQuarantinedOverride?: boolean;
}

/** Outcome status of a single escalation attempt. */
export type EscalationStatus = "applied" | "rejected" | "skipped" | "error";

/** Audit record of one selective escalation attempt. */
export interface EscalationAttempt {
  /** Table identifier. */
  readonly tableId: string;
  /** 0-based row index. */
  readonly rowIndex: number;
  /** Flag identifier that triggered this attempt. */
  readonly flagId: string;
  /** Provider kind used. */
  readonly provider: EscalationProviderKind;
  /** Model identifier used. */
  readonly model: string;
  /** Attempt outcome. */
  readonly status: EscalationStatus;
  /** Reason explaining the outcome. */
  readonly reason: string;
  /** True when the candidate correction passed math re-verification. */
  readonly reverified: boolean;
  /** ISO-8601 timestamp. */
  readonly timestamp: string;
}

/** Output of the pure-TypeScript .xlsx workbook emitter. */
export interface WorkbookEmitResult {
  /** Raw .xlsx ZIP bytes. */
  readonly buffer: Uint8Array;
  /** Ordered worksheet names inside the workbook. */
  readonly sheetNames: readonly string[];
  /** Number of ZIP entries written. */
  readonly entryCount: number;
  /** Lowercase hex SHA-256 hash of the emitted workbook. */
  readonly sha256: string;
  /** Byte length of the emitted workbook. */
  readonly byteLength: number;
}

/** Deterministic audit trail embedded in Sheet 3 and returned by the pipeline. */
export interface AuditTrail {
  /** SHA-256 hash of the canonical input payload. */
  readonly inputSha256: string;
  /** SHA-256 hash of the emitted .xlsx workbook. */
  readonly outputSha256: string;
  /** Source file basename. */
  readonly sourceName: string;
  /** True when sanitizer found zero issues. */
  readonly sanitizerClean: boolean;
  /** True when sanitizer quarantined the document. */
  readonly quarantined: boolean;
  /** Count of sanitizer findings. */
  readonly findingCount: number;
  /** Human-readable summary of the active airgap policy. */
  readonly airgapSummary: string;
  /** Final fidelity score after verification and any accepted escalations. */
  readonly fidelityScore: number;
  /** Recorded escalation attempts. */
  readonly escalations: readonly EscalationAttempt[];
  /** ISO-8601 timestamp. */
  readonly createdAt: string;
}

/** Pluggable extractor adapter interface for custom input formats. */
export interface ExtractorAdapter {
  /** Adapter name. */
  readonly name: string;
  /** Return true when this adapter handles the lowercase file extension (e.g., ".pdf"). */
  supports(ext: string): boolean;
  /** Extract structured financial tables from raw file bytes. */
  extract(input: Uint8Array, sourceName: string): Promise<ExtractedDocument>;
}

/** Options controlling pipeline execution. */
export interface PipelineOptions {
  /** Optional airgap policy (required for convertFileInAirgap). */
  readonly airgap?: AirgapPolicy;
  /** Optional selective escalation configuration. */
  readonly escalation?: EscalationConfig;
  /** Allowed penny tolerance for financial math comparisons (default 0.01). */
  readonly pennyTolerance?: number;
  /** Minimum confidence below which rows are flagged for review (default 0.85). */
  readonly minConfidence?: number;
  /** Optional pluggable extractor adapter. */
  readonly extractor?: ExtractorAdapter;
  /** Optional output filename inside outputDir. */
  readonly outputFileName?: string;
  /** Optional deterministic clock override. */
  readonly now?: () => Date;
  /** Optional fetch implementation override for testing. */
  readonly fetchImpl?: typeof fetch;
  /** When true, emit the workbook even if posted ending-balance tie-out fails. */
  readonly allowReconciliationMismatch?: boolean;
}

/** Complete result returned by runPipeline or convertFileInAirgap. */
export interface PipelineResult {
  /** Final sanitized (and possibly escalated) document. */
  readonly document: ExtractedDocument;
  /** Pre-model sanitizer result. */
  readonly sanitizer: DocumentSanitizeResult;
  /** Final math verification result. */
  readonly verification: MathVerificationResult;
  /** All escalation attempts performed. */
  readonly escalations: readonly EscalationAttempt[];
  /** Emitted .xlsx workbook bytes and metadata. */
  readonly workbook: WorkbookEmitResult;
  /** Resolved output .xlsx path when written to disk. */
  readonly outputPath?: string;
  /** Deterministic audit trail. */
  readonly audit: AuditTrail;
  /** Integer-cent bank-statement reconciliation diagnostics. */
  readonly reconciliation: BankReconciliation;
  /** Parsed tax form when the source text is a supported information return. */
  readonly taxForm: ParsedTaxForm | null;
}

/** Result of manual npm registry update check. */
export interface CheckUpdateResult {
  /** Package name checked. */
  readonly packageName: string;
  /** Installed local version. */
  readonly currentVersion: string;
  /** Latest published version, or null on error/unpublished. */
  readonly latestVersion: string | null;
  /** True when a newer version exists on npm. */
  readonly updateAvailable: boolean;
  /** Check outcome status. */
  readonly status: "up-to-date" | "update-available" | "not-published" | "error";
  /** Human-readable status message. */
  readonly message: string;
}

/** Options for building a redacted GitHub issue URL. */
export interface FeedbackOptions {
  /** Issue template type. */
  readonly type: "bug" | "feature";
  /** Optional issue title. */
  readonly title?: string;
  /** Optional problem or bug summary. */
  readonly summary?: string;
  /** Optional diagnostic logs. */
  readonly logs?: string;
  /** Optional package version override. */
  readonly packageVersion?: string;
  /** Optional Node.js version override. */
  readonly nodeVersion?: string;
  /** Optional OS platform override. */
  readonly platform?: string;
}

/** Injectable CLI I/O streams for deterministic testing. */
export interface CliIo {
  /** Write to stdout. */
  readonly stdout: (text: string) => void;
  /** Write to stderr. */
  readonly stderr: (text: string) => void;
  /** Whether stdout is an interactive TTY. */
  readonly isTty: boolean;
  /** Whether CI mode is active. */
  readonly isCi: boolean;
  /** Optional fetch implementation override. */
  readonly fetchImpl?: typeof fetch;
  /** Optional CLI script path override for install-mode detection. */
  readonly scriptPath?: string;
  /** Optional environment map override for install-mode detection. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Optional package-manager command runner override for testing updates. */
  readonly commandRunner?: (file: string, args: readonly string[]) => { readonly status: number; readonly stdout: string; readonly stderr: string };
  /** Optional working directory used to locate a local CHANGELOG.md. */
  readonly cwd?: string;
  /** Optional home directory used to resolve the What's New state path. */
  readonly homedir?: string;
  /** Optional injected CHANGELOG.md markdown for offline What's New output. */
  readonly changelogMarkdown?: string;
  /** Optional caller-supplied GitHub Release objects for changelog deltas. */
  readonly changelogReleases?: readonly unknown[];
  /** Optional What's New state file path override. */
  readonly statePath?: string;
}

/** Result returned by runCli. */
export interface CliResult {
  /** Process exit code (0 on success). */
  readonly exitCode: number;
}
