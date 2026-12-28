# Changelog

All notable changes to `sovereign-pdf-to-xlsx` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Features

- Capture optional Form 1099-B Box 1f `marketDiscountCents` and municipal/tax-exempt lot markers (`isMunicipalTaxExempt`) from labeled rows, table columns, and muni section headers.
- User-initiated `whats-new` and `check-update` changelog deltas read local `CHANGELOG.md` only, refuse symlink and vault paths, and never phone home in the background.

### Bug fixes

- Keep Form 1099-B `Cost or other basis` when a lot prints `Return of capital basis adjustment`, `basis adjustment`, or `ROC`, and capture that amount separately as optional `rocBasisAdjustmentCents`.
- Keep real 1099-B lots whose security names contain `TOTAL` (for example `VANGUARD TOTAL STK ETF`, `TOTALENERGIES SE`, and `FIDELITY TOTAL MARKET INDEX`) while still excluding true summary rows such as `Total Short-Term Covered`.
- Parse 1099-B year-end summary `[proceeds, basis, gain/loss]` from labeled lines and 3-column or 4-column total rows without treating Box 1g wash-sale amounts as gain/loss.
- Preserve Form 1099-B Box 2 short-term/long-term classification when the term line appears after a single labeled lot, without regressing multi-lot labeled-block section transitions or inline 5-lot parsing.
- Exclude 1099-B category, subtotal, and summary rows such as `Total Short-Term Covered`, `Subtotal Long-Term Noncovered`, `Category A Total`, and `Category A` so they never double-count proceeds, basis, wash sales, or gain/loss.
- Parse date-less single-line Form 1099-B lots with labeled `Proceeds`/`Basis`/`Cost`/`Wash`/`Gain` fields or positional money columns, defaulting absent wash-sale amounts to `$0` without copying basis into wash, and tying lot totals to the summary to the cent.
- Flush an in-progress labeled-block 1099-B lot under the previous section's term and covered status before applying the next section header.
- Parse every lot on multi-lot Form 1099-B brokerage statements and raise `B1099_LOT_SUMMARY_MISMATCH` when lot proceeds, basis, or gain/loss do not tie to the reported summary to the cent.
- Reject impossible calendar dates such as `2026-02-31` during CSV/statement/JSON intake, and fail closed in the reconcile gate on invalid dates or `incomplete` reconciliation status without writing a workbook.
- Parse `125.50-`, `125.50 DR`, and `125.50 CR` with exact integer-cent arithmetic, and reject impossible calendar dates such as `2026-02-31`.
- Multi-page bank-statement stitching across repeated headers/footers, with exact integer-cent running-balance continuity and period tie-out (`opening + credits - debits === closing`).
- Structured reconciliation diagnostics in JSON output and a dedicated `Reconciliation` worksheet, including discrepancy cents and the offending row/page index.
- Deterministic zero-LLM parsers for W-2 (boxes 1–20), 1099-NEC/MISC/INT/DIV, and Schedule K-1 (1065 and 1120-S), with masked/validated TINs and formula-safe `.xlsx` export.
- Replace polynomial bank-statement and tax-form money/balance regexes with linear-time scanners so CodeQL ReDoS alerts stay at zero.
- Fail closed on unknown CLI flags and missing flag values for `convert`, `verify`, and `feedback` (FM-001).
- Parse RFC 4180 quoted newlines, reject unclosed quotes and ragged/truncated CSV/TSV rows, and reject empty table inputs (FM-007).
- Reject empty, NUL-bearing, PDF, and ZIP/OOXML payloads presented as `.csv`/`.tsv`/`.json` (FM-027).
- Flag non-finite and non-numeric money cells instead of reporting fidelity 100 (FM-029).
- Reject incomplete descriptor reads instead of silently converting a short buffer (FM-007).

### Tax-law updates

- Check W-2 Box 4 Social Security tax withheld against the statutory annual SS tax cap (TY2025 `$10,918.20`, TY2026 `$11,439.00`) and flag material Box 6 Medicare discrepancies versus 1.45% of Box 5 plus 0.9% Additional Medicare Tax over `$200,000`.
- W-2 Social Security wage-base cap flag, W-2 Box 12 letter codes, 1099-DIV qualified-dividend overflow flag, Form 1099-B parsing, full Schedule K-1 boxes 1–20, and preservation of already-masked TINs.

## [0.2.0] - 2026-12-24

### Features

- Zero-telemetry offline build-age hint: bakes release date `2026-12-24` into the build and emits one stderr line suggesting `sovereign-pdf-to-xlsx check-update` on interactive TTYs once a build is >90 days old (silent in CI, pipes, `--json`, `--format=json`, `--quiet`, or with `NO_UPDATE_NOTIFIER`; zero network calls, watchers, or state files).
- Explicit opt-in `update` and `check-update --apply` commands (with `--dry-run` and `--json`): detects global npm/pnpm/yarn/bun installs and upgrades via direct argument list (no shell), while leaving local `node_modules`, `npx` caches, and source checkouts untouched and printing the exact upgrade command.
- Year-less `MM/DD` bank-statement intake with deterministic December-to-January year inference from the statement period.
- Posted-balance exclusion of `PENDING`/memo rows, trailing-minus and `DR`/`CR` sign parsing, and deterministic duplicate-transaction diagnostics.
- Fail-closed `RECONCILIATION_MISMATCH` gate that refuses to write a workbook unless `--allow-reconciliation-mismatch` is set.

## [0.1.1] - 2026-12-24

### Changed

- Patch release with no code or behavior changes beyond the version number. It lets the GitHub Actions release workflow publish to npm through OIDC Trusted Publishing, with provenance.

## [0.1.0] - 2026-12-24

### Features

- Deterministic zero-LLM pre-model sanitizer (`scanUntrustedText`, `sanitizeUntrustedDocument`, `neutralizeSpreadsheetFormula`) blocking Trojan Source bidi overrides, zero-width characters, Unicode tags, and prompt-injection payloads with quarantine support.
- Least-privilege filesystem and network airgap policy (`resolveContainedPath`, `validateAirgapPolicy`, `validateInferenceEndpoint`) with symlink-escape and SSRF protection.
- Financial table parsers (`parseCsvTables`, `parseJsonDocument`, `normalizeMoney`, `normalizeIsoDate`) compatible with `sovereign-pdf-extract`, `sovereign-ooxml-text-extract`, and `sovereign-file-intake` payloads plus sibling diagnostic cross-hints on unsupported formats.
- Hard financial math and invariant verifier (`verifyDocumentMath`) checking running balances, closing balances, column totals, line-item `qty * rate === amount`, and row confidence with 0-100 `fidelityScore` and structured `review.flags`.
- Provider-agnostic selective row escalation (`escalateFlaggedRows`) supporting OpenAI-compatible, xAI/Grok, Anthropic, Gemini, Ollama/vLLM/llama.cpp, and custom adapters with strict JSON validation and automatic math re-verification.
- Zero-dependency pure-TypeScript ZIP (`src/zipWriter.ts`) and OOXML `.xlsx` workbook emitter (`src/xlsxWriter.ts`) producing three-sheet workbooks (`Extracted Tables`, `Review Flags`, `Audit Trail`) with typed numbers, ISO dates, live `=SUM(...)` and `=ROUND(...)` tie-out formulas, page/bbox citations, and yellow/red review-flag cell fills.
- Full CLI (`convert`, `verify`, `check-update`, `feedback`, `--help`, `--version`) with redacted GitHub issue URLs and zero CI/pipe/JSON noise.
