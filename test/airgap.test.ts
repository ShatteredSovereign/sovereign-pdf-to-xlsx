import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  resolveContainedPath,
  summarizeAirgapPolicy,
  validateAirgapDirectories,
  validateInferenceEndpoint,
} from "../src/index.js";

describe("airgap policy", () => {
  let tmpRoot = "";
  let intakeDir = "";
  let outputDir = "";
  let outsideDir = "";

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "spx-airgap-"));
    intakeDir = path.join(tmpRoot, "intake");
    outputDir = path.join(tmpRoot, "output");
    outsideDir = path.join(tmpRoot, "outside");
    await Promise.all([
      fs.mkdir(intakeDir, { recursive: true }),
      fs.mkdir(outputDir, { recursive: true }),
      fs.mkdir(outsideDir, { recursive: true }),
    ]);
  });

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it("allows valid read inside intakeDir and write inside outputDir", async () => {
    const file = path.join(intakeDir, "stmt.csv");
    await fs.writeFile(file, "Date,Amount\n2026-12-01,100\n");
    const r = await resolveContainedPath(intakeDir, "stmt.csv", "read");
    expect(r.allowed).toBe(true);
    expect(r.resolvedPath).toBe(await fs.realpath(file));

    const w = await resolveContainedPath(outputDir, "out.xlsx", "write");
    expect(w.allowed).toBe(true);

    // Existing file overwrite inside outputDir
    const existing = path.join(outputDir, "existing.xlsx");
    await fs.writeFile(existing, "x");
    const w2 = await resolveContainedPath(outputDir, existing, "write");
    expect(w2.allowed).toBe(true);
  });

  it("blocks path traversal, null bytes, and symlink escapes", async () => {
    const secret = path.join(outsideDir, "secret.txt");
    await fs.writeFile(secret, "top-secret");

    expect((await resolveContainedPath(intakeDir, "", "read")).allowed).toBe(false);
    expect((await resolveContainedPath(intakeDir, "a\0b", "read")).allowed).toBe(false);
    expect((await resolveContainedPath(intakeDir, "../outside/secret.txt", "read")).allowed).toBe(false);

    const symRead = path.join(intakeDir, "link.csv");
    await fs.symlink(secret, symRead);
    const readEscape = await resolveContainedPath(intakeDir, "link.csv", "read");
    expect(readEscape.allowed).toBe(false);

    const symOutDir = path.join(outputDir, "sub");
    await fs.symlink(outsideDir, symOutDir);
    const writeEscape = await resolveContainedPath(outputDir, "sub/pwn.xlsx", "write");
    expect(writeEscape.allowed).toBe(false);
  });

  it("validates distinct non-overlapping intakeDir and outputDir", async () => {
    expect((await validateAirgapDirectories({ intakeDir, outputDir })).allowed).toBe(true);
    expect((await validateAirgapDirectories({ intakeDir, outputDir: intakeDir })).allowed).toBe(false);

    const nested = path.join(intakeDir, "nested");
    await fs.mkdir(nested);
    expect((await validateAirgapDirectories({ intakeDir, outputDir: nested })).allowed).toBe(false);
    expect((await validateAirgapDirectories({ intakeDir: "/nonexistent/dir/xyz", outputDir })).allowed).toBe(false);
  });

  it("enforces loopback and BYOK endpoint lock and blocks SSRF", () => {
    expect(validateInferenceEndpoint("http://127.0.0.1:11434/api/generate", { localOnly: true }).allowed).toBe(true);
    expect(validateInferenceEndpoint("http://localhost:8000/v1/chat/completions", { localOnly: true }).allowed).toBe(true);
    expect(validateInferenceEndpoint("http://[::1]:11434/api/generate", { localOnly: true }).allowed).toBe(true);

    expect(validateInferenceEndpoint("https://api.openai.com/v1/chat/completions", { localOnly: true }).allowed).toBe(false);
    expect(validateInferenceEndpoint("https://api.openai.com/v1/chat/completions", {}).allowed).toBe(false);
    expect(
      validateInferenceEndpoint("https://api.openai.com/v1/chat/completions", {
        allowedByokEndpoint: "https://api.openai.com/v1/chat/completions",
      }).allowed,
    ).toBe(true);

    expect(
      validateInferenceEndpoint("https://evil.example.com/v1/chat/completions", {
        allowedByokEndpoint: "https://api.openai.com/v1/chat/completions",
      }).allowed,
    ).toBe(false);

    // HTTP BYOK, invalid URLs, credentials in URL, SSRF metadata IPs
    expect(validateInferenceEndpoint("not-a-url", {}).allowed).toBe(false);
    expect(validateInferenceEndpoint("ftp://127.0.0.1/file", {}).allowed).toBe(false);
    expect(validateInferenceEndpoint("http://user:pass@127.0.0.1:8080/v1", {}).allowed).toBe(false);
    expect(validateInferenceEndpoint("http://169.254.169.254/latest/meta-data", {}).allowed).toBe(false);
    expect(validateInferenceEndpoint("http://169.254.10.20/foo", {}).allowed).toBe(false);
    expect(validateInferenceEndpoint("http://0.0.0.0:11434/api", {}).allowed).toBe(false);
    expect(
      validateInferenceEndpoint("https://api.openai.com/v1", {
        allowedByokEndpoint: "http://api.openai.com/v1",
      }).allowed,
    ).toBe(false);
    expect(
      validateInferenceEndpoint("https://api.openai.com/v1", {
        allowedByokEndpoint: "not-a-url",
      }).allowed,
    ).toBe(false);
    expect(
      validateInferenceEndpoint("https://169.254.169.254/v1", {
        allowedByokEndpoint: "https://169.254.169.254/v1",
      }).allowed,
    ).toBe(false);
  });

  it("summarizes airgap policy safely", () => {
    expect(summarizeAirgapPolicy()).toContain("in-memory");
    expect(summarizeAirgapPolicy({ intakeDir, outputDir, localOnly: true })).toContain("loopback-only");
    expect(
      summarizeAirgapPolicy({
        intakeDir,
        outputDir,
        allowedByokEndpoint: "https://api.x.ai/v1/chat/completions",
      }),
    ).toContain("https://api.x.ai");
  });
});
