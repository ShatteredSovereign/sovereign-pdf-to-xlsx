/**
 * Provider-agnostic selective row escalation with quarantine enforcement,
 * airgap URL validation, and automatic financial math re-verification.
 *
 * @packageDocumentation
 */
import { validateInferenceEndpoint } from "./airgap.js";
import { invokeEscalationProvider, parseEscalationCorrection } from "./escalationProviders.js";
import { verifyDocumentMath } from "./verifier.js";
import type {
  AirgapPolicy,
  EscalationAttempt,
  EscalationConfig,
  EscalationCorrection,
  EscalationRequest,
  ExtractedDocument,
  ExtractedRow,
  ExtractedTable,
  MathVerificationResult,
  ReviewFlag,
} from "./types.js";

export { parseEscalationCorrection };

/** Result of running selective escalation over flagged rows. */
export interface EscalationRunResult {
  /** Updated document with accepted corrections applied. */
  readonly document: ExtractedDocument;
  /** Re-verified math result after escalation. */
  readonly verification: MathVerificationResult;
  /** Ordered audit log of every escalation attempt. */
  readonly attempts: readonly EscalationAttempt[];
}

/** Options for {@link escalateFlaggedRows}. */
export interface EscalateRowsOptions {
  /** Whether the sanitizer quarantined the document. */
  readonly quarantined: boolean;
  /** Active airgap policy controlling allowed inference endpoints. */
  readonly airgap?: Pick<AirgapPolicy, "localOnly" | "allowedByokEndpoint">;
  /** Penny tolerance used during re-verification. */
  readonly pennyTolerance?: number;
  /** Minimum confidence used during re-verification. */
  readonly minConfidence?: number;
  /** Clock override. */
  readonly now?: () => Date;
  /** Fetch override. */
  readonly fetchImpl?: typeof fetch;
}

interface EscalationContext {
  readonly config: EscalationConfig;
  readonly options: EscalateRowsOptions;
  readonly timestamp: string;
}

interface EscalationState {
  readonly doc: ExtractedDocument;
  readonly verification: MathVerificationResult;
}

function pickDefinedStringFields(f: EscalationCorrection["fields"]): Partial<ExtractedRow> {
  return {
    ...(f.date !== undefined ? { date: f.date } : {}),
    ...(f.description !== undefined ? { description: f.description } : {}),
  };
}

function pickDefinedNumericFields(f: EscalationCorrection["fields"]): Partial<ExtractedRow> {
  return {
    ...(f.quantity !== undefined ? { quantity: f.quantity } : {}),
    ...(f.rate !== undefined ? { rate: f.rate } : {}),
    ...(f.amount !== undefined ? { amount: f.amount } : {}),
    ...(f.debit !== undefined ? { debit: f.debit } : {}),
    ...(f.credit !== undefined ? { credit: f.credit } : {}),
    ...(f.balance !== undefined ? { balance: f.balance } : {}),
  };
}

function applyCorrectionToRow(row: ExtractedRow, c: EscalationCorrection): ExtractedRow {
  return {
    ...row,
    confidence: Math.max(row.confidence ?? 0, c.confidence),
    ...pickDefinedStringFields(c.fields),
    ...pickDefinedNumericFields(c.fields),
  };
}

function cloneWithRowUpdate(
  doc: ExtractedDocument,
  tableId: string,
  rowIndex: number,
  correction: EscalationCorrection,
): ExtractedDocument {
  const tables: ExtractedTable[] = doc.tables.map((t) => {
    if (t.id !== tableId) return t;
    const rows = t.rows.map((r) => (r.rowIndex === rowIndex ? applyCorrectionToRow(r, correction) : r));
    return { ...t, rows };
  });
  return { ...doc, tables };
}

function makeAttempt(
  flag: ReviewFlag,
  ctx: EscalationContext,
  outcome: { status: EscalationAttempt["status"]; reason: string; reverified: boolean },
): EscalationAttempt {
  return {
    tableId: flag.tableId,
    rowIndex: flag.rowIndex ?? -1,
    flagId: flag.id,
    provider: ctx.config.provider,
    model: ctx.config.model,
    status: outcome.status,
    reason: outcome.reason,
    reverified: outcome.reverified,
    timestamp: ctx.timestamp,
  };
}

function findRowContext(
  doc: ExtractedDocument,
  flag: ReviewFlag,
): { row: ExtractedRow; headers: readonly string[] } | null {
  if (flag.rowIndex === undefined) return null;
  const table = doc.tables.find((t) => t.id === flag.tableId);
  if (table === undefined) return null;
  const row = table.rows.find((r) => r.rowIndex === flag.rowIndex);
  return row !== undefined ? { row, headers: table.headers } : null;
}

function errorCount(v: MathVerificationResult): number {
  return v.flags.filter((f) => f.severity === "error").length;
}

function evaluateCandidateCorrection(
  state: EscalationState,
  flag: ReviewFlag,
  correction: EscalationCorrection,
  ctx: EscalationContext,
): { state: EscalationState; attempt: EscalationAttempt } {
  const candidateDoc = cloneWithRowUpdate(state.doc, flag.tableId, flag.rowIndex ?? 0, correction);
  const candidateVerify = verifyDocumentMath(candidateDoc, {
    ...(ctx.options.pennyTolerance !== undefined ? { pennyTolerance: ctx.options.pennyTolerance } : {}),
    ...(ctx.options.minConfidence !== undefined ? { minConfidence: ctx.options.minConfidence } : {}),
  });
  const curErrs = errorCount(state.verification);
  const nextErrs = errorCount(candidateVerify);
  const improved =
    flag.severity === "error"
      ? nextErrs < curErrs
      : nextErrs <= curErrs && candidateVerify.fidelityScore > state.verification.fidelityScore;
  if (!improved) {
    return {
      state,
      attempt: makeAttempt(flag, ctx, { status: "rejected", reason: "Correction failed math re-verification.", reverified: false }),
    };
  }
  return {
    state: { doc: candidateDoc, verification: candidateVerify },
    attempt: makeAttempt(flag, ctx, { status: "applied", reason: correction.rationale, reverified: true }),
  };
}

async function processSingleFlag(
  state: EscalationState,
  flag: ReviewFlag,
  ctx: EscalationContext,
): Promise<{ state: EscalationState; attempt: EscalationAttempt }> {
  const rowCtx = findRowContext(state.doc, flag);
  if (rowCtx === null || flag.rowIndex === undefined) {
    return {
      state,
      attempt: makeAttempt(flag, ctx, { status: "skipped", reason: "Flag is not scoped to a single row.", reverified: false }),
    };
  }
  const req: EscalationRequest = {
    tableId: flag.tableId,
    rowIndex: flag.rowIndex,
    flag,
    row: rowCtx.row,
    contextHeaders: rowCtx.headers,
    ...(flag.citation !== undefined ? { citation: flag.citation } : {}),
  };
  try {
    const correction = await invokeEscalationProvider(req, ctx.config, ctx.options.fetchImpl);
    if (correction === null) {
      return {
        state,
        attempt: makeAttempt(flag, ctx, { status: "rejected", reason: "Model returned invalid or empty JSON correction.", reverified: false }),
      };
    }
    return evaluateCandidateCorrection(state, flag, correction, ctx);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return { state, attempt: makeAttempt(flag, ctx, { status: "error", reason, reverified: false }) };
  }
}

function checkPreconditions(ctx: EscalationContext): string | null {
  if (ctx.options.quarantined && ctx.config.allowQuarantinedOverride !== true) {
    return "Blocked: document quarantined by pre-model sanitizer.";
  }
  if (ctx.config.provider === "custom") {
    return null;
  }
  const airgapCheck = validateInferenceEndpoint(ctx.config.endpoint, ctx.options.airgap ?? { localOnly: true });
  return airgapCheck.allowed ? null : `Airgap blocked endpoint: ${airgapCheck.reason ?? "denied"}`;
}

/**
 * Escalates only flagged rows to the configured BYOK or local inference endpoint,
 * enforcing quarantine, airgap URL lock, strict JSON parsing, and math re-verification.
 */
export async function escalateFlaggedRows(
  doc: ExtractedDocument,
  initialVerification: MathVerificationResult,
  config: EscalationConfig,
  options: EscalateRowsOptions,
): Promise<EscalationRunResult> {
  const ctx: EscalationContext = {
    config,
    options,
    timestamp: (options.now ?? (() => new Date()))().toISOString(),
  };
  const rowFlags = initialVerification.flags.filter((f) => f.rowIndex !== undefined);
  const blockReason = checkPreconditions(ctx);
  if (blockReason !== null) {
    const skipped = rowFlags.map((f) =>
      makeAttempt(f, ctx, { status: "skipped", reason: blockReason, reverified: false }),
    );
    return { document: doc, verification: initialVerification, attempts: skipped };
  }

  let state: EscalationState = { doc, verification: initialVerification };
  const attempts: EscalationAttempt[] = [];
  for (const flag of rowFlags) {
    const step = await processSingleFlag(state, flag, ctx);
    state = step.state;
    attempts.push(step.attempt);
  }
  return { document: state.doc, verification: state.verification, attempts };
}
