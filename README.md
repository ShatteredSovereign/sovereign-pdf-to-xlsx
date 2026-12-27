# sovereign-pdf-to-xlsx

[![CI](https://github.com/ShatteredSovereign/sovereign-pdf-to-xlsx/actions/workflows/ci.yml/badge.svg)](https://github.com/ShatteredSovereign/sovereign-pdf-to-xlsx/actions/workflows/ci.yml)
[![PR Gate](https://github.com/ShatteredSovereign/sovereign-pdf-to-xlsx/actions/workflows/pr-gate.yml/badge.svg)](https://github.com/ShatteredSovereign/sovereign-pdf-to-xlsx/actions/workflows/pr-gate.yml)
[![CodeQL](https://github.com/ShatteredSovereign/sovereign-pdf-to-xlsx/actions/workflows/codeql.yml/badge.svg)](https://github.com/ShatteredSovereign/sovereign-pdf-to-xlsx/actions/workflows/codeql.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Zero-dependency TypeScript financial table harness for Grok Build and Node.js: deterministic pre-model sanitization, hard financial math verification, airgapped selective BYOK/local escalation, and a pure-TypeScript OOXML `.xlsx` emitter.

![sovereign-pdf-to-xlsx terminal demo](docs/demo.gif)

## Why This Exists

Turning extracted bank statements, invoices, receipts, trial balances, and accounting schedules into audit-ready Excel workbooks usually fails in three places:

1. **Untrusted text reaches an LLM unsanitized:** Trojan Source bidi overrides, zero-width characters, Unicode tags, and prompt-injection strings hidden inside vendor memos can hijack model calls.
2. **Silent arithmetic drift:** OCR digit swaps break running balances, line-item math (`qty * rate`), and column totals without anyone noticing until reconciliation.
3. **Bloated spreadsheet dependencies and formula injection:** Third-party Excel libraries add transitive CVE surface and rarely neutralize untrusted cells starting with `=CMD|...` or `+...`.

`sovereign-pdf-to-xlsx` runs a strict five-stage pipeline with **zero runtime dependencies**:

```text
extract (JSON / CSV / TSV / ExtractorAdapter)
  -> zero-LLM sanitizer (Trojan Source / invisible Unicode / prompt-injection quarantine)
  -> hard financial math verifier (running balances, closing balances, column totals, qty*rate)
  -> airgapped selective row escalation (loopback or single HTTPS BYOK, strict JSON + re-verify)
  -> pure-TS OOXML .xlsx emitter (typed numbers, ISO dates, live =SUM/=ROUND formulas, Reconciliation sheet)
```

## Benchmark Highlights

Full reproducible results in [docs/BENCHMARK.md](docs/BENCHMARK.md) (`npm run benchmark`):

- **32,119 rows/sec** end-to-end on a 5,000-row ledger (`155.67 ms`, `217.9 KB` valid 3-sheet `.xlsx`).
- **296,890 scans/sec** on the zero-LLM pre-model sanitizer (50,000 hostile payloads quarantined in `168.41 ms`).
- **97.0% row-level escalation reduction** on a 100-row ledger with 3 OCR typos, lifting fidelity to `100/100` after automatic math re-verification.

## Install

```bash
npm install sovereign-pdf-to-xlsx
```

Requires Node.js `>=22.12.0`.

## CLI Usage

```bash
# Airgapped conversion: read-only intakeDir -> write-only outputDir
sovereign-pdf-to-xlsx convert statement.csv \
  --intake-dir ./intake \
  --output-dir ./staging \
  --local-only \
  --strict

# Posted ending-balance tie-out fails closed unless this override is set
# sovereign-pdf-to-xlsx convert statement.csv --intake-dir ./intake --output-dir ./staging --allow-reconciliation-mismatch

# Verify extracted tables (CSV, TSV, or sovereign-pdf-extract JSON) without writing .xlsx
sovereign-pdf-to-xlsx verify ./intake/statement.json --strict --json

# Manual-only npm update check and opt-in global upgrade (never runs automatically)
sovereign-pdf-to-xlsx check-update
sovereign-pdf-to-xlsx update --dry-run

# Local What's New notes from CHANGELOG.md (user-initiated, zero network calls)
sovereign-pdf-to-xlsx whats-new
sovereign-pdf-to-xlsx whats-new --all

# Generate a redacted GitHub bug or feature URL
sovereign-pdf-to-xlsx feedback --bug --title "Balance check question"
```

## Library Usage

```ts
import { convertFileInAirgap, parseCsvTables, runPipeline } from "sovereign-pdf-to-xlsx";

// 1. In-memory pipeline
const doc = parseCsvTables(csvText, "checking-dec.csv");
const result = await runPipeline(doc, {
  escalation: {
    provider: "ollama",
    endpoint: "http://127.0.0.1:11434/api/generate",
    model: "qwen2.5:14b",
  },
});

console.log(result.verification.fidelityScore); // 0..100
console.log(result.sanitizer.quarantined);      // false on clean docs
console.log(result.workbook.sheetNames);        // ["Extracted Tables", "Review Flags", "Audit Trail", "Reconciliation"]
console.log(result.reconciliation.status);      // "balanced" | "discrepancy" | "incomplete" | "not_applicable"

// 2. Airgapped filesystem conversion (blocks .. traversal and symlink escapes)
const saved = await convertFileInAirgap("checking-dec.csv", {
  airgap: {
    intakeDir: "/data/intake",
    outputDir: "/data/staging",
    localOnly: true,
  },
});
console.log(saved.outputPath);
```

## Emitted `.xlsx` Workbook Structure

Every generated workbook is a spec-compliant OOXML ZIP built with `node:zlib` containing:

1. **`Extracted Tables`**: Typed numeric cells (`#,##0.00`), ISO dates (`yyyy-mm-dd`), live `=SUM(...)` total rows, live `=ROUND(total - stated, 2)` tie-out check rows, `Page` and `BBox` citation columns, yellow/red review-flag cell fills, and apostrophe-neutralized untrusted formula strings.
2. **`Review Flags`**: Every warning and error finding with code, table, row, column, expected vs. actual values, exact discrepancy, source citation, and message.
3. **`Audit Trail`**: Input SHA-256 hash, sanitizer verdict, quarantine status, active airgap policy summary, final fidelity score, UTC timestamp, and per-row escalation audit log.
4. **`Reconciliation`**: Integer-cent bank-statement period tie-out (`opening + credits - debits === closing`), row-by-row running-balance checks, and the exact offending row/page when a break is found.
5. **`Tax Form`** (when the source is a W-2, 1099-NEC/MISC/INT/DIV, or Schedule K-1): masked TINs and typed boxes.

Multi-page bank statements are stitched across repeated page headers and footers before verification. Tax forms are parsed deterministically with zero LLM calls. All monetary math uses exact integer cents.

## Security and Airgap Boundaries

See [SECURITY.md](SECURITY.md) for the full threat model:

- **Pre-model quarantine:** Any Trojan Source bidi override, Unicode tag character, or prompt-injection phrase sets `quarantined: true` and blocks LLM escalation by default.
- **Filesystem containment:** `resolveContainedPath` uses `fs.realpath` to enforce read-only `intakeDir` and write-only `outputDir`, rejecting `..` traversal, null bytes, and symlink escapes.
- **Network lock:** `validateInferenceEndpoint` permits only loopback (`127.0.0.1`, `localhost`, `::1`) or one explicit `https://` BYOK URL, blocking cloud metadata SSRF IPs (`169.254.169.254`, `0.0.0.0`, etc.), embedded URL credentials, and HTTP redirects (`redirect: "error"`).
- **No implicit `process.env` reads:** Library modules never touch environment variables; BYOK keys are passed explicitly.

## Known Limits

- Raw `.pdf`, `.docx`, `.xlsx`, and legacy Office binary parsing is intentionally delegated to focused extractors via `ExtractorAdapter` or JSON input. When an unsupported extension is passed, the CLI emits a neutral stderr hint pointing to the matching sibling tool.
- The deterministic sanitizer catches invisible Unicode, Trojan Source bidi controls, Unicode tags, and known prompt-injection signatures; novel natural-language social engineering remains possible and should still be treated as untrusted data.

## Sovereign Document Suite

- [sovereign-file-intake](https://github.com/ShatteredSovereign/sovereign-file-intake) : magic-byte sniffing, container inspection, mismatch and polyglot detection
- [sovereign-pdf-extract](https://github.com/ShatteredSovereign/sovereign-pdf-extract) : local-first PDF extraction with offline OCR and bounding-box citations
- [sovereign-ooxml-text-extract](https://github.com/ShatteredSovereign/sovereign-ooxml-text-extract) : zero-dep `.docx`, `.xlsx`, `.pptx` text extraction
- [sovereign-legacy-office-extract](https://github.com/ShatteredSovereign/sovereign-legacy-office-extract) : hardened legacy Office, RTF, and ODF extraction
- [sovereign-accounting](https://github.com/ShatteredSovereign/sovereign-accounting) : local-first double-entry bookkeeping CLI

## Infinite Systems

This repository is the MIT source. Infinite Systems also publishes these pages:

- [Desktop product page](https://infinitesystems.org/products/pdf-to-xlsx): the desktop edition of this harness
- [Live browser demos](https://infinitesystems.org/demo): interactive sandboxes that run in the browser, no signup required
- [Pricing](https://infinitesystems.org/pricing): Scale x Module pricing

## Feedback and Support

- Star on GitHub: https://github.com/ShatteredSovereign/sovereign-pdf-to-xlsx
- Report a bug or request a feature: https://github.com/ShatteredSovereign/sovereign-pdf-to-xlsx/issues/new/choose (or run `sovereign-pdf-to-xlsx feedback`)

## License

MIT
