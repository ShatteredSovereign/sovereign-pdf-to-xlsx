# Architecture

`sovereign-pdf-to-xlsx` is organized as a strict acyclic module graph with zero runtime dependencies and zero implicit `process.env` reads in library code.

## Module Dependency Graph

```text
src/types.ts                  (pure TypeScript contracts)
  <- src/constants.ts         (named limits, sanitizer tables, sibling hints)
    <- src/normalizers.ts     (accounting money/date normalizers & sibling hints)
      <- src/csvRecords.ts    (RFC 4180 CSV/TSV records + PDF/ZIP/empty intake guards)
      <- src/parser.ts        (CSV/TSV/JSON table parsers with prototype-key guard)
    <- src/sanitizer.ts       (zero-LLM Trojan Source / prompt-injection / formula sanitizer)
    <- src/numericGuards.ts   (non-finite and non-numeric money-cell guards)
    <- src/airgap.ts          (realpath intake/output containment + loopback/BYOK URL lock)
    <- src/verifier.ts        (running balance, column total, line-item math verifier)
    <- src/httpClient.ts      (bounded native fetch with AbortController, no redirects, byte cap)
      <- src/escalationProviders.ts (Map-dispatched provider payloads & strict JSON parser)
        <- src/escalation.ts  (selective row escalation with quarantine/airgap + re-verify)
    <- src/zipWriter.ts       (pure-TS ZIP writer/reader using node:zlib deflateRawSync + CRC32)
      <- src/xlsxTemplates.ts (static OOXML metadata, styles, worksheet XML wrapper)
        <- src/xlsxWriter.ts  (pure-TS OOXML 3-sheet workbook emitter with live formulas)
          <- src/pipeline.ts  (extract -> sanitize -> verify -> escalate -> emit orchestrator)
            <- src/checkUpdate.ts (manual-only npm registry update check)
            <- src/feedback.ts    (redacted GitHub issue URL builder)
            <- src/index.ts       (explicit named public library exports)
            <- src/cli.ts         (subcommand dispatcher: convert, verify, check-update, feedback)
              <- src/bin.ts       (CLI executable entry point)
```

## Key Design Decisions

1. **Sanitize before any model sees data:** `runPipeline` always executes `sanitizeUntrustedDocument` first. If any high-severity finding triggers `quarantined: true`, escalation is blocked unless an explicit human-reviewed override is set.
2. **Airgap by construction:** `convertFileInAirgap` validates `intakeDir` (read-only) and `outputDir` (write-only) with `fs.realpath` before opening any file descriptor, and `validateInferenceEndpoint` locks outbound HTTP to loopback or a single configured HTTPS BYOK URL with redirects disabled.
3. **Verify-then-accept escalation:** Model-proposed row corrections are parsed through a strict schema guard (rejecting prototype keys and non-finite numbers) and re-verified with `verifyDocumentMath`. Corrections to math errors are accepted only if they strictly reduce the error count.
4. **Zero-dependency OOXML emitter:** Generating `.xlsx` directly with `node:zlib` and deterministic XML avoids third-party spreadsheet library CVEs, bloat, and formatting drift while preserving typed numbers, ISO dates, live `=SUM(...)` tie-out formulas, and review-flag fills.
5. **No plain-object dynamic dispatch:** All provider adapters, CLI commands, and sibling hints use `Map`, and JSON parsers reject `__proto__`, `constructor`, and `prototype`.
