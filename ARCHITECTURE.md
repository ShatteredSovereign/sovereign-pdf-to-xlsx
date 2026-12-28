# Architecture

`sovereign-pdf-to-xlsx` is organized as a strict acyclic module graph with zero runtime dependencies and zero implicit `process.env` reads in library code.

## Module Dependency Graph

```text
src/types.ts                  (pure TypeScript contracts)
  <- src/constants.ts         (named limits, sanitizer tables, sibling hints)
    <- src/moneyCents.ts      (exact integer-cent money arithmetic)
    <- src/moneyTokens.ts     (linear-time accounting money-token scanner)
    <- src/normalizers.ts     (integer-cent money/date normalizers & sibling hints)
      <- src/calendarDates.ts (impossible calendar-date rejection for CSV/statement intake)
      <- src/csvRecords.ts    (RFC 4180 CSV/TSV records + PDF/ZIP/empty intake guards)
      <- src/parser.ts        (CSV/TSV/JSON table parsers with prototype-key guard)
      <- src/bankDateMatch.ts (linear ISO/slash/named bank-statement date scanners)
      <- src/bankDates.ts     (year-less MM/DD matching and Dec->Jan year inference)
      <- src/bankPending.ts   (PENDING/memo posted-row exclusion)
      <- src/bankParse.ts     (multi-page bank-statement text parser)
      <- src/textIntake.ts    (CSV/TSV intake with bank-statement dump fallback)
      <- src/tableIntake.ts   (built-in CSV/TSV/JSON intake for the pipeline)
      <- src/bankStitch.ts    (stitch multi-page bank tables across repeated headers)
      <- src/bankDuplicates.ts (deterministic duplicate posted-transaction detection)
      <- src/reconcileGate.ts (fail-closed mismatch, incomplete, and invalid-date gate)
      <- src/bankReconcile.ts (integer-cent running-balance and period tie-out)
      <- src/tax1099bSummary.ts (1099-B category, subtotal, and summary-row detection)
      <- src/tax1099bRoc.ts (1099-B return-of-capital and basis-adjustment detection)
      <- src/tax1099bLotMoney.ts (labeled and positional 1099-B lot money extraction)
      <- src/tax1099bSummaryTotals.ts (1099-B year-end proceeds, basis, and gain/loss totals)
      <- src/tax1099bMuni.ts (1099-B municipal and tax-exempt lot/section markers)
      <- src/tax1099bLotFields.ts (1099-B lot field, CUSIP, term, and covered helpers)
      <- src/tax1099bLots.ts  (multi-lot Form 1099-B extraction and summary totals)
      <- src/tax1099b.ts      (deterministic Form 1099-B parser)
      <- src/taxFlags.ts      (W-2 SS/Medicare, 1099-DIV, and 1099-B lot-summary flags)
      <- src/taxForms.ts      (deterministic W-2 / 1099 / K-1 parsers)
      <- src/documentPrep.ts  (specialize tax forms or stitch bank statements)
    <- src/sanitizer.ts       (zero-LLM Trojan Source / prompt-injection / formula sanitizer)
    <- src/numericGuards.ts   (non-finite and non-numeric money-cell guards)
    <- src/airgap.ts          (realpath intake/output containment + loopback/BYOK URL lock)
    <- src/verifierMath.ts    (shared integer-cent verifier helpers and context)
      <- src/verifierBalances.ts (running-balance and closing-balance checks)
        <- src/verifier.ts    (running balance, column total, line-item math verifier)
    <- src/httpClient.ts      (bounded native fetch with AbortController, no redirects, byte cap)
      <- src/escalationProviders.ts (Map-dispatched provider payloads & strict JSON parser)
        <- src/escalation.ts  (selective row escalation with quarantine/airgap + re-verify)
    <- src/zipWriter.ts       (pure-TS ZIP writer/reader using node:zlib deflateRawSync + CRC32)
      <- src/xlsxTemplates.ts (static OOXML metadata, styles, worksheet XML wrapper)
        <- src/xlsxCells.ts   (OOXML cell XML helpers and column letters)
        <- src/xlsxExtraSheets.ts (Reconciliation and Tax Form worksheet builders)
          <- src/xlsxWriter.ts  (pure-TS OOXML workbook emitter with live formulas)
            <- src/pipeline.ts  (extract -> sanitize -> stitch/parse -> verify -> escalate -> emit)
              <- src/checkUpdate.ts (manual-only npm registry update check)
              <- src/changelogParse.ts (Keep a Changelog parser for What's New deltas)
              <- src/changelogDelta.ts (multi-version changelog aggregation)
              <- src/changelogFormat.ts (What's New text, markdown, and JSON reports)
              <- src/whatsNewState.ts (local first-launch What's New state; vault/symlink refusal)
              <- src/changelogLoad.ts (local CHANGELOG.md loader; symlink/vault refusal)
              <- src/whatsNewCommand.ts (user-initiated whats-new command)
              <- src/feedback.ts    (redacted GitHub issue URL builder)
              <- src/index.ts       (explicit named public library exports)
              <- src/cliVerify.ts   (CLI verify intake, prep, math, and reconciliation)
              <- src/updateCommand.ts (check-update changelog delta from local CHANGELOG.md)
              <- src/cli.ts         (subcommand dispatcher: convert, verify, check-update, whats-new, feedback)
                <- src/bin.ts       (CLI executable entry point)
```

## Key Design Decisions

1. **Sanitize before any model sees data:** `runPipeline` always executes `sanitizeUntrustedDocument` first. If any high-severity finding triggers `quarantined: true`, escalation is blocked unless an explicit human-reviewed override is set.
2. **Airgap by construction:** `convertFileInAirgap` validates `intakeDir` (read-only) and `outputDir` (write-only) with `fs.realpath` before opening any file descriptor, and `validateInferenceEndpoint` locks outbound HTTP to loopback or a single configured HTTPS BYOK URL with redirects disabled.
3. **Verify-then-accept escalation:** Model-proposed row corrections are parsed through a strict schema guard (rejecting prototype keys and non-finite numbers) and re-verified with `verifyDocumentMath`. Corrections to math errors are accepted only if they strictly reduce the error count.
4. **Zero-dependency OOXML emitter:** Generating `.xlsx` directly with `node:zlib` and deterministic XML avoids third-party spreadsheet library CVEs, bloat, and formatting drift while preserving typed numbers, ISO dates, live `=SUM(...)` tie-out formulas, and review-flag fills.
5. **No plain-object dynamic dispatch:** All provider adapters, CLI commands, and sibling hints use `Map`, and JSON parsers reject `__proto__`, `constructor`, and `prototype`.
