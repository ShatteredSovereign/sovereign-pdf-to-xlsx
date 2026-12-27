import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import {
  changelogDeltaHasNotes,
  compareSemver,
  computeChangelogDelta,
  formatChangelogDelta,
  isVaultPath,
  markVersionSeen,
  normalizeVersion,
  parseChangelogMarkdown,
  parseGitHubReleases,
  readLastSeenVersion,
  readLocalChangelogMarkdown,
  resolveWhatsNewStatePath,
  shouldShowWhatsNew,
} from "../src/index.js";
import type { CliIo } from "../src/types.js";

const SAMPLE = `# Changelog

## [Unreleased]

### Features
- Future work

## [0.3.2] - 2026-03-02

### Features
- Future export helper

### Bug fixes
- Crash on empty input

## [0.2.0] - 2026-02-01

### Features
- Export helper

### Tax-law updates
- 2026 standard deduction tables

## [0.1.1] - 2026-01-15

### Tax-law updates
- Updated filing deadline note

### Bug fixes
- Off-by-one in parser

## [0.1.0] - 2026-01-01

### Changed
- Initial public API
`;

const tmpDirs: string[] = [];

function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spx-whats-new-"));
  tmpDirs.push(dir);
  return dir;
}

function makeIo(overrides: Partial<CliIo> = {}): { io: CliIo; out: () => string; err: () => string } {
  let out = "";
  let err = "";
  return {
    io: {
      stdout: (chunk) => {
        out += chunk;
      },
      stderr: (chunk) => {
        err += chunk;
      },
      isTty: false,
      isCi: true,
      ...overrides,
    },
    out: () => out,
    err: () => err,
  };
}

function trySymlink(target: string, linkPath: string): boolean {
  try {
    fs.symlinkSync(target, linkPath);
    return true;
  } catch {
    return false;
  }
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop();
    if (dir !== undefined) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("changelog parser and semver delta", () => {
  it("parses Keep a Changelog sections into the four standard groups", () => {
    const releases = parseChangelogMarkdown(SAMPLE);
    expect(releases.map((r) => r.version)).toEqual(["unreleased", "0.3.2", "0.2.0", "0.1.1", "0.1.0"]);
    expect(releases.find((r) => r.version === "0.2.0")?.features).toEqual(["Export helper"]);
    expect(releases.find((r) => r.version === "0.2.0")?.taxLawUpdates).toEqual(["2026 standard deduction tables"]);
    expect(releases.find((r) => r.version === "0.1.1")?.bugFixes).toEqual(["Off-by-one in parser"]);
  });

  it("aggregates skipped releases and formats a What's New report", () => {
    const delta = computeChangelogDelta(SAMPLE, "0.1.0", "0.3.2");
    expect(delta.releases.map((r) => r.version)).toEqual(["0.3.2", "0.2.0", "0.1.1"]);
    expect(delta.features).toEqual(["Future export helper", "Export helper"]);
    expect(delta.bugFixes).toEqual(["Crash on empty input", "Off-by-one in parser"]);
    expect(delta.taxLawUpdates).toEqual(["2026 standard deduction tables", "Updated filing deadline note"]);
    expect(changelogDeltaHasNotes(delta)).toBe(true);
    expect(formatChangelogDelta(delta, { format: "text" })).toContain("What's New (v0.1.0 -> v0.3.2)");
    expect(formatChangelogDelta(delta, { format: "markdown" })).toContain("## What's New");
    expect(formatChangelogDelta(delta, { format: "json" })).toContain("Export helper");
    expect(formatChangelogDelta(null)).toContain("No documented changes");
  });

  it("parses GitHub releases and fails safe on malformed input", () => {
    const delta = computeChangelogDelta(
      [{ tag_name: "v0.2.0", body: "### Features\n- From GitHub\n", published_at: "2026-01-15T00:00:00Z" }],
      "0.1.0",
      "0.2.0",
    );
    expect(delta.features).toEqual(["From GitHub"]);
    expect(parseChangelogMarkdown(null)).toEqual([]);
    expect(parseGitHubReleases(null)).toEqual([]);
    expect(computeChangelogDelta(SAMPLE, "nope", "0.3.2").releases).toEqual([]);
    expect(computeChangelogDelta({ bad: true }, "0.1.0", "0.2.0").releases).toEqual([]);
    expect(normalizeVersion("v1.2.3")).toBe("1.2.3");
    expect(normalizeVersion(1)).toBeNull();
    expect(compareSemver("0.10.0", "0.9.0")).toBe(1);
    expect(compareSemver("0.2.0", "0.2.0")).toBe(0);
    expect(compareSemver("0.1.0", "0.2.0")).toBe(-1);
    expect(compareSemver("bad", "bad")).toBe(0);
  });

  it("classifies unsectioned bullets, GitHub dates, and empty markdown reports", () => {
    const classified = parseChangelogMarkdown([
      "## [0.4.0] - 2026-12-26",
      "- Added a feature without a section.",
      "- New helper without a section.",
      "- Fixed a bug without a section.",
      "- Fix another bug without a section.",
      "- Tax-law note without a section.",
      "- Statutory note without a section.",
      "- Ordinary changed note.",
      "-   ",
      "### Features:",
      "- Sectioned feature.",
      "### Unknown heading",
      "- Mapped to changed.",
    ].join("\r\n"));
    expect(classified[0]?.features).toContain("Added a feature without a section.");
    expect(classified[0]?.bugFixes).toContain("Fixed a bug without a section.");
    expect(classified[0]?.taxLawUpdates).toContain("Tax-law note without a section.");
    expect(classified[0]?.changed).toContain("Ordinary changed note.");

    const stamped = parseGitHubReleases([
      { tag_name: "v0.2.0", body: "## [0.2.0]\n\n### Features\n\n- Dated from GitHub.\n", published_at: "2026-12-25T12:00:00Z" },
      { tag_name: "v0.2.0", body: "- duplicate skipped.\n" },
      { tag_name: "not-semver", body: "- ignored.\n" },
      { body: "- missing tag.\n" },
      "nope",
      { tag_name: "v0.5.0", body: null, published_at: "not-a-date" },
      { tag_name: "v0.6.0", body: "## [0.6.0] - 2026-12-20\n\n### Features\n\n- Already dated.\n", published_at: "2026-12-25T00:00:00Z" },
    ]);
    expect(stamped[0]?.date).toBe("2026-12-25");
    expect(stamped.find((r) => r.version === "0.6.0")?.date).toBe("2026-12-20");
    expect(formatChangelogDelta(computeChangelogDelta("", "0.1.0", "0.2.0"), { format: "markdown" })).toContain(
      "No documented changes",
    );
    expect(formatChangelogDelta({ fromVersion: "custom", toVersion: "also-custom", changed: ["Keep raw."] })).toContain(
      "custom -> also-custom",
    );
  });
});

describe("What's New state, vault paths, and symlink refusal", () => {
  it("shows notes on first launch, then hides them after markVersionSeen", () => {
    const statePath = path.join(makeTmpDir(), "whats-new.json");
    expect(shouldShowWhatsNew(statePath, "0.2.0")).toBe(true);
    expect(markVersionSeen(statePath, "v0.2.0")).toBe(true);
    expect(readLastSeenVersion(statePath)).toBe("0.2.0");
    expect(shouldShowWhatsNew(statePath, "0.2.0")).toBe(false);
    expect(shouldShowWhatsNew(statePath, "0.3.0")).toBe(true);
  });

  it("refuses vault paths and uses path.join for Windows-safe locations", () => {
    const dir = makeTmpDir();
    const vaultPath = path.join(dir, "vault", "whats-new.json");
    expect(isVaultPath(vaultPath)).toBe(true);
    expect(markVersionSeen(vaultPath, "0.2.0")).toBe(false);
    expect(fs.existsSync(vaultPath)).toBe(false);
    expect(readLastSeenVersion(vaultPath)).toBeNull();
    expect(shouldShowWhatsNew(vaultPath, "0.2.0")).toBe(false);
    expect(resolveWhatsNewStatePath({ XDG_CONFIG_HOME: dir }, dir)).toBe(
      path.join(dir, "sovereign-pdf-to-xlsx", "whats-new.json"),
    );
  });

  it("refuses a symlinked CHANGELOG.md and a symlinked state file", () => {
    const dir = makeTmpDir();
    const realLog = path.join(dir, "CHANGELOG.real.md");
    fs.writeFileSync(realLog, SAMPLE);
    const linkedLog = path.join(dir, "CHANGELOG.md");
    if (trySymlink(realLog, linkedLog)) {
      expect(readLocalChangelogMarkdown(undefined, dir)).toBeNull();
    }
    const realState = path.join(dir, "state.real.json");
    fs.writeFileSync(realState, JSON.stringify({ lastSeenVersion: "0.1.0" }));
    const linkedState = path.join(dir, "whats-new.json");
    if (trySymlink(realState, linkedState)) {
      expect(readLastSeenVersion(linkedState)).toBeNull();
      expect(markVersionSeen(linkedState, "0.2.0")).toBe(false);
    }
  });

  it("covers fail-safe loader and state branches", () => {
    const dir = makeTmpDir();
    expect(readLocalChangelogMarkdown(undefined, "")).toBeNull();
    expect(readLocalChangelogMarkdown("", dir)).toBeNull();
    expect(readLocalChangelogMarkdown(path.join(dir, "missing-bin.js"), dir)).toBeNull();
    fs.mkdirSync(path.join(dir, "pkg"));
    fs.writeFileSync(path.join(dir, "pkg", "package.json"), '{"name":"x"}\n');
    expect(readLocalChangelogMarkdown(path.join(dir, "pkg", "bin.js"), path.join(dir, "pkg"))).toBeNull();
    fs.mkdirSync(path.join(dir, "pkg", "CHANGELOG.md"));
    expect(readLocalChangelogMarkdown(path.join(dir, "pkg", "bin.js"), path.join(dir, "pkg"))).toBeNull();
    fs.rmSync(path.join(dir, "pkg", "CHANGELOG.md"), { recursive: true, force: true });
    fs.writeFileSync(path.join(dir, "pkg", "CHANGELOG.md"), "x".repeat(1_048_577));
    expect(readLocalChangelogMarkdown(path.join(dir, "pkg", "bin.js"), path.join(dir, "pkg"))).toBeNull();
    fs.writeFileSync(path.join(dir, "pkg", "CHANGELOG.md"), "# Changelog\n");
    expect(readLocalChangelogMarkdown(path.join(dir, "pkg", "bin.js"), path.join(dir, "pkg"))).toBe("# Changelog\n");
    fs.mkdirSync(path.join(dir, "cwd-notes"));
    fs.writeFileSync(path.join(dir, "cwd-notes", "CHANGELOG.md"), "# from cwd\n");
    fs.rmSync(path.join(dir, "pkg", "CHANGELOG.md"));
    expect(readLocalChangelogMarkdown(path.join(dir, "pkg", "bin.js"), path.join(dir, "cwd-notes"))).toBe("# from cwd\n");
    expect(readLocalChangelogMarkdown(path.join(dir, "vault", "bin.js"), path.join(dir, "vault"))).toBeNull();

    expect(readLastSeenVersion("")).toBeNull();
    expect(readLastSeenVersion("bad\0path")).toBeNull();
    expect(shouldShowWhatsNew(path.join(dir, "missing.json"), "nope")).toBe(false);
    expect(markVersionSeen(path.join(dir, "state.json"), "nope")).toBe(false);
    fs.mkdirSync(path.join(dir, "as-dir.json"));
    expect(readLastSeenVersion(path.join(dir, "as-dir.json"))).toBeNull();
    fs.writeFileSync(path.join(dir, "huge.json"), "x".repeat(5000));
    expect(readLastSeenVersion(path.join(dir, "huge.json"))).toBeNull();
    fs.writeFileSync(path.join(dir, "bad-ver.json"), JSON.stringify({ lastSeenVersion: "nope" }));
    expect(readLastSeenVersion(path.join(dir, "bad-ver.json"))).toBeNull();
    fs.writeFileSync(path.join(dir, "bad-json.json"), "{");
    expect(readLastSeenVersion(path.join(dir, "bad-json.json"))).toBeNull();
    fs.writeFileSync(path.join(dir, "blocked"), "x");
    expect(markVersionSeen(path.join(dir, "blocked", "state.json"), "0.2.0")).toBe(false);
    expect(resolveWhatsNewStatePath({ SOVEREIGN_WHATS_NEW_STATE: path.join(dir, "custom.json") }, dir)).toBe(
      path.join(dir, "custom.json"),
    );
    expect(resolveWhatsNewStatePath({}, dir)).toBe(path.join(dir, ".config", "sovereign-pdf-to-xlsx", "whats-new.json"));
    expect(isVaultPath(1)).toBe(false);
    expect(isVaultPath("   ")).toBe(false);
  });
});

describe("CLI check-update and whats-new", () => {
  it("prints the local changelog delta during a manual check-update", async () => {
    const cli = makeIo({
      changelogMarkdown: SAMPLE,
      fetchImpl: (async () => new Response(JSON.stringify({ version: "0.3.2" }), { status: 200 })) as typeof fetch,
    });
    expect((await runCli(["check-update"], cli.io)).exitCode).toBe(0);
    expect(cli.out()).toContain("Update available");
    expect(cli.out()).toContain("What's New");
    expect(cli.out()).toContain("Future export helper");
  });

  it("includes changelogDelta in check-update --json without extra network calls", async () => {
    let fetches = 0;
    const cli = makeIo({
      changelogReleases: [{ tag_name: "v0.3.2", body: "### Features\n- GitHub note\n", published_at: "2026-03-02" }],
      fetchImpl: (async () => {
        fetches += 1;
        return new Response(JSON.stringify({ version: "0.3.2" }), { status: 200 });
      }) as typeof fetch,
    });
    expect((await runCli(["check-update", "--json"], cli.io)).exitCode).toBe(0);
    expect(fetches).toBe(1);
    const parsed = JSON.parse(cli.out()) as { changelogDelta: { features: string[] } };
    expect(parsed.changelogDelta.features).toEqual(["GitHub note"]);
  });

  it("shows first-launch notes, marks them seen, and supports --all/--peek/--json", async () => {
    const statePath = path.join(makeTmpDir(), "whats-new.json");
    const first = makeIo({ changelogMarkdown: SAMPLE, statePath });
    expect((await runCli(["whats-new"], first.io)).exitCode).toBe(0);
    expect(first.out()).toContain("What's New");
    expect(readLastSeenVersion(statePath)).toBe("0.2.0");

    const second = makeIo({ changelogMarkdown: SAMPLE, statePath });
    expect((await runCli(["whats-new"], second.io)).exitCode).toBe(0);
    expect(second.out()).toContain("No unseen release notes.");

    const peek = makeIo({ changelogMarkdown: SAMPLE, statePath });
    expect((await runCli(["whats-new", "--all", "--peek"], peek.io)).exitCode).toBe(0);
    expect(peek.out()).toContain("Export helper");

    const json = makeIo({ changelogMarkdown: SAMPLE, statePath });
    expect((await runCli(["whats-new", "--json", "--all"], json.io)).exitCode).toBe(0);
    expect(JSON.parse(json.out()).version).toBe("0.2.0");

    const bad = makeIo({ changelogMarkdown: SAMPLE, statePath });
    expect((await runCli(["whats-new", "--force"], bad.io)).exitCode).toBe(2);
    expect(bad.err()).toContain("Unknown option for whats-new");
  });

  it("prints empty-range notes and resolves default state from injected env", async () => {
    const dir = makeTmpDir();
    const empty = makeIo({
      changelogMarkdown: "# Changelog\n",
      homedir: dir,
      env: { XDG_CONFIG_HOME: dir },
    });
    expect((await runCli(["whats-new"], empty.io)).exitCode).toBe(0);
    expect(empty.out()).toContain("No documented changes");

    const help = makeIo();
    expect((await runCli(["--help"], help.io)).exitCode).toBe(0);
    expect(help.out()).toContain("whats-new");
  });

  it("refuses whats-new when the state path is inside a vault directory", async () => {
    const vaultState = path.join(makeTmpDir(), "vault", "whats-new.json");
    const cli = makeIo({ changelogMarkdown: SAMPLE, statePath: vaultState });
    expect((await runCli(["whats-new"], cli.io)).exitCode).toBe(1);
    expect(cli.err()).toContain("vault");
  });
});
