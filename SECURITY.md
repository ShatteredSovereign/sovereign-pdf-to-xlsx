# Security Policy

## Supported Versions

Security fixes are provided for the latest `0.x` release on the `main` branch.

## Reporting a Vulnerability

Please report security vulnerabilities privately using GitHub Private Vulnerability Reporting:

https://github.com/ShatteredSovereign/sovereign-pdf-to-xlsx/security/advisories/new

Do not open a public GitHub issue for security bugs.

## Security Guarantees and Scope

- **Zero runtime dependencies:** Pure TypeScript using only Node.js built-ins (`node:crypto`, `node:fs`, `node:os`, `node:path`, `node:zlib`).
- **Deterministic zero-LLM pre-model sanitizer:** Every untrusted document is scanned for Trojan Source bidi overrides, zero-width characters, Unicode tag characters, control characters, and prompt-injection payloads before any model ever sees it. Flagged inputs are quarantined (`quarantined: true`) and blocked from escalation by default.
- **Least-privilege filesystem airgap:** `convertFileInAirgap` enforces read-only containment inside `intakeDir` and write-only containment inside `outputDir` using `fs.realpath`, blocking path traversal (`..`) and symlink escapes.
- **Network lock and SSRF prevention:** Outbound escalation is restricted to loopback hosts (`127.0.0.1`, `localhost`, `::1`) or a single user-configured HTTPS BYOK endpoint, with HTTP redirects disabled (`redirect: "error"`), cloud metadata IPs blocked, `AbortController` timeouts, and streaming response byte caps.
- **Spreadsheet formula injection defense:** Untrusted text cells beginning with `=`, `+`, `-`, `@`, `\t`, or `\r` are neutralized with a leading apostrophe before writing OOXML XML.
- **No implicit credential discovery:** Library modules never read `process.env`. API keys must be supplied explicitly on `EscalationConfig`.
