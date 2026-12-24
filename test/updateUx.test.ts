import { describe, expect, it } from "vitest";
import {
  BUILD_AGE_HINT_DAYS,
  TOOL_RELEASE_DATE,
  applyUpdate,
  buildAgeDays,
  buildAgeHintLine,
  classifyInstallPath,
  detectInstallMode,
  detectLocalPackageManager,
  isAgeHintSuppressed,
  isGlobalInstall,
  parseIsoDateUtc,
  spawnTarget,
  upgradeCommandFor,
} from "../src/index.js";
import { runCli } from "../src/cli.js";
import type { CliIo } from "../src/types.js";

function makeIo(overrides: Partial<CliIo> = {}): {
  readonly io: CliIo;
  readonly out: string[];
  readonly err: string[];
} {
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIo = {
    stdout: (chunk) => {
      out.push(chunk);
    },
    stderr: (chunk) => {
      err.push(chunk);
    },
    isTty: true,
    isCi: false,
    ...overrides,
  };
  return { io, out, err };
}

function mockFetchVersion(version: string, status = 200): typeof fetch {
  return (async () =>
    new Response(JSON.stringify({ version }), {
      status,
      headers: { "content-type": "application/json" },
    })) as unknown as typeof fetch;
}

describe("offline build-age hint (updateNotice)", () => {
  it("parses valid ISO dates and rejects malformed or impossible calendar dates", () => {
    expect(parseIsoDateUtc("2026-12-24")).toBe(Date.UTC(2026, 11, 24));
    expect(parseIsoDateUtc("2024-02-29")).toBe(Date.UTC(2024, 1, 29));
    expect(parseIsoDateUtc("2026-02-29")).toBeNull();
    expect(parseIsoDateUtc("2026-02-30")).toBeNull();
    expect(parseIsoDateUtc("2026-13-01")).toBeNull();
    expect(parseIsoDateUtc("not-a-date")).toBeNull();
    expect(parseIsoDateUtc("2026/12/24")).toBeNull();
    expect(parseIsoDateUtc("")).toBeNull();
  });

  it("computes build age in whole UTC days and returns null on invalid inputs", () => {
    expect(buildAgeDays("2026-12-24", new Date("2026-12-24T12:00:00Z"))).toBe(0);
    expect(buildAgeDays("2026-12-24", new Date("2027-03-24T00:00:00Z"))).toBe(90);
    expect(buildAgeDays("2026-12-24", new Date("2027-03-25T00:00:00Z"))).toBe(91);
    expect(buildAgeDays("bad", new Date("2027-03-25T00:00:00Z"))).toBeNull();
    expect(buildAgeDays("2026-12-24", new Date(Number.NaN))).toBeNull();
  });

  it("stays silent on or before 90 days and emits one neutral line after 90 days on interactive TTY", () => {
    expect(TOOL_RELEASE_DATE).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(BUILD_AGE_HINT_DAYS).toBe(90);

    const day90 = buildAgeHintLine({
      toolName: "sovereign-pdf-to-xlsx",
      version: "0.2.0",
      releaseDate: "2026-12-24",
      now: new Date("2027-03-24T23:59:59Z"),
      isStderrTty: true,
      argv: ["verify", "a.csv"],
      env: {},
    });
    expect(day90).toBeNull();

    const day91 = buildAgeHintLine({
      toolName: "sovereign-pdf-to-xlsx",
      version: "0.2.0",
      releaseDate: "2026-12-24",
      now: new Date("2027-03-25T00:00:00Z"),
      isStderrTty: true,
      argv: ["verify", "a.csv"],
      env: {},
    });
    expect(day91).toBe(
      'Note: sovereign-pdf-to-xlsx 0.2.0 is over 90 days old. Run "sovereign-pdf-to-xlsx check-update" to check npm.',
    );
  });

  it("suppresses the hint on non-TTY, CI, NO_UPDATE_NOTIFIER, --json, --format=json, --format json, and --quiet", () => {
    const base = {
      toolName: "sovereign-pdf-to-xlsx",
      version: "0.2.0",
      releaseDate: "2026-01-01",
      now: new Date("2027-01-01T00:00:00Z"),
      isStderrTty: true,
      argv: [] as string[],
      env: {} as Record<string, string | undefined>,
    };

    expect(buildAgeHintLine({ ...base, isStderrTty: false })).toBeNull();
    expect(buildAgeHintLine({ ...base, env: { CI: "true" } })).toBeNull();
    expect(buildAgeHintLine({ ...base, env: { CI: "1" } })).toBeNull();
    expect(buildAgeHintLine({ ...base, env: { NO_UPDATE_NOTIFIER: "1" } })).toBeNull();
    expect(buildAgeHintLine({ ...base, env: { NO_UPDATE_NOTIFIER: "true" } })).toBeNull();
    expect(buildAgeHintLine({ ...base, argv: ["--json"] })).toBeNull();
    expect(buildAgeHintLine({ ...base, argv: ["--quiet"] })).toBeNull();
    expect(buildAgeHintLine({ ...base, argv: ["--format=json"] })).toBeNull();
    expect(buildAgeHintLine({ ...base, argv: ["--format", "json"] })).toBeNull();
    expect(buildAgeHintLine({ ...base, releaseDate: "invalid" })).toBeNull();

    // Falsy CI / NO_UPDATE_NOTIFIER values do not suppress
    expect(isAgeHintSuppressed({ isStderrTty: true, argv: [], env: { CI: "false", NO_UPDATE_NOTIFIER: "0" } })).toBe(false);
    expect(isAgeHintSuppressed({ isStderrTty: true, argv: ["--format", "text"], env: { CI: "" } })).toBe(false);
  });
});

describe("install-mode detection and self-update (selfUpdate)", () => {
  it("classifies npx and global pnpm/yarn/bun install paths across POSIX and Windows", () => {
    expect(classifyInstallPath("/home/u/.npm/_npx/abc123/node_modules/sovereign-pdf-to-xlsx/dist/bin.js")).toBe("npx");
    expect(classifyInstallPath("/home/u/.pnpm-global/5/node_modules/sovereign-pdf-to-xlsx/dist/bin.js")).toBe("global-pnpm");
    expect(classifyInstallPath("c:/users/u/appdata/local/pnpm/global/5/node_modules/sovereign-pdf-to-xlsx/dist/bin.js")).toBe("global-pnpm");
    expect(classifyInstallPath("/home/u/.config/yarn/global/node_modules/sovereign-pdf-to-xlsx/dist/bin.js")).toBe("global-yarn");
    expect(classifyInstallPath("c:/users/u/appdata/local/yarn/data/global/node_modules/sovereign-pdf-to-xlsx/dist/bin.js")).toBe("global-yarn");
    expect(classifyInstallPath("/home/u/.bun/install/global/node_modules/sovereign-pdf-to-xlsx/dist/bin.js")).toBe("global-bun");
    expect(classifyInstallPath("/work/app/node_modules/sovereign-pdf-to-xlsx/dist/bin.js")).toBeNull();
  });

  it("detects global prefixes, POSIX/Windows node_modules, local source checkouts, and unknown paths", () => {
    expect(detectInstallMode({ scriptPath: undefined, env: {} })).toBe("unknown");
    expect(detectInstallMode({ scriptPath: "", env: {} })).toBe("unknown");

    // Global prefix env vars
    expect(
      detectInstallMode({
        scriptPath: "/opt/npm-global/lib/node_modules/sovereign-pdf-to-xlsx/dist/bin.js",
        env: { npm_config_prefix: "/opt/npm-global/" },
        realpath: (p) => p,
        exists: () => false,
      }),
    ).toBe("global-npm");

    expect(
      detectInstallMode({
        scriptPath: "C:\\Users\\u\\AppData\\Roaming\\npm\\node_modules\\sovereign-pdf-to-xlsx\\dist\\bin.js",
        env: { npm_config_prefix: "C:\\Users\\u\\AppData\\Roaming\\npm" },
        realpath: (p) => p,
        exists: () => false,
      }),
    ).toBe("global-npm");

    expect(
      detectInstallMode({
        scriptPath: "/home/u/.local/share/pnpm/node_modules/sovereign-pdf-to-xlsx/dist/bin.js",
        env: { PNPM_HOME: "/home/u/.local/share/pnpm" },
        realpath: (p) => p,
        exists: () => false,
      }),
    ).toBe("global-pnpm");

    // /usr/local/lib/node_modules -> global-npm
    expect(
      detectInstallMode({
        scriptPath: "/usr/local/lib/node_modules/sovereign-pdf-to-xlsx/dist/bin.js",
        env: {},
        realpath: (p) => p,
        exists: () => false,
      }),
    ).toBe("global-npm");

    // Local node_modules with sibling package.json -> local
    expect(
      detectInstallMode({
        scriptPath: "/work/my-app/node_modules/sovereign-pdf-to-xlsx/dist/bin.js",
        env: {},
        realpath: (p) => p,
        exists: (p) => p === "/work/my-app/package.json",
      }),
    ).toBe("local");

    // Windows local node_modules with sibling package.json -> local
    expect(
      detectInstallMode({
        scriptPath: "C:\\work\\my-app\\node_modules\\sovereign-pdf-to-xlsx\\dist\\bin.js",
        env: {},
        realpath: (p) => p,
        exists: (p) => p === "C:\\work\\my-app\\package.json",
      }),
    ).toBe("local");

    // Global node_modules without sibling package.json -> global-npm
    expect(
      detectInstallMode({
        scriptPath: "/custom/prefix/node_modules/sovereign-pdf-to-xlsx/dist/bin.js",
        env: {},
        realpath: (p) => p,
        exists: () => false,
      }),
    ).toBe("global-npm");

    // Source checkout (no node_modules, ancestor package.json) -> local
    expect(
      detectInstallMode({
        scriptPath: "/work/repo/dist/bin.js",
        env: {},
        realpath: (p) => p,
        exists: (p) => p === "/work/repo/package.json",
      }),
    ).toBe("local");

    // Isolated script with no package.json anywhere -> unknown
    expect(
      detectInstallMode({
        scriptPath: "/tmp/orphan/bin.js",
        env: {},
        realpath: () => {
          throw new Error("ENOENT");
        },
        exists: () => false,
      }),
    ).toBe("unknown");

    // Edge case: node_modules at root index 0
    expect(
      detectInstallMode({
        scriptPath: "node_modules/sovereign-pdf-to-xlsx/dist/bin.js",
        env: {},
        realpath: (p) => p,
        exists: () => false,
      }),
    ).toBe("unknown");
  });

  it("detects local package managers from lockfiles across POSIX and Windows paths", () => {
    expect(detectLocalPackageManager(undefined)).toBe("npm");
    expect(
      detectLocalPackageManager(
        "/work/app/node_modules/sovereign-pdf-to-xlsx/dist/bin.js",
        (p) => p === "/work/app/package.json" || p === "/work/app/pnpm-lock.yaml",
      ),
    ).toBe("pnpm");
    expect(
      detectLocalPackageManager(
        "/work/app/dist/bin.js",
        (p) => p === "/work/app/package.json" || p === "/work/app/yarn.lock",
      ),
    ).toBe("yarn");
    expect(
      detectLocalPackageManager(
        "C:\\work\\app\\dist\\bin.js",
        (p) => p === "C:\\work\\app\\package.json" || p === "C:\\work\\app\\bun.lock",
      ),
    ).toBe("bun");
    expect(detectLocalPackageManager("/work/app/dist/bin.js", () => false)).toBe("npm");
  });

  it("builds upgrade commands, spawn targets, and enforces global-only non-shell execution", () => {
    expect(isGlobalInstall("global-npm")).toBe(true);
    expect(isGlobalInstall("global-pnpm")).toBe(true);
    expect(isGlobalInstall("global-yarn")).toBe(true);
    expect(isGlobalInstall("global-bun")).toBe(true);
    expect(isGlobalInstall("local")).toBe(false);
    expect(isGlobalInstall("npx")).toBe(false);
    expect(isGlobalInstall("unknown")).toBe(false);

    expect(upgradeCommandFor("global-npm", "sovereign-pdf-to-xlsx", "npm").command).toBe("npm install -g sovereign-pdf-to-xlsx@latest");
    expect(upgradeCommandFor("global-pnpm", "sovereign-pdf-to-xlsx", "npm").command).toBe("pnpm add -g sovereign-pdf-to-xlsx@latest");
    expect(upgradeCommandFor("global-yarn", "sovereign-pdf-to-xlsx", "npm").command).toBe("yarn global add sovereign-pdf-to-xlsx@latest");
    expect(upgradeCommandFor("global-bun", "sovereign-pdf-to-xlsx", "npm").command).toBe("bun add -g sovereign-pdf-to-xlsx@latest");
    expect(upgradeCommandFor("npx", "sovereign-pdf-to-xlsx", "npm").command).toBe("npx sovereign-pdf-to-xlsx@latest");
    expect(upgradeCommandFor("local", "sovereign-pdf-to-xlsx", "pnpm").command).toBe("pnpm add -D sovereign-pdf-to-xlsx@latest");
    expect(upgradeCommandFor("local", "sovereign-pdf-to-xlsx", "yarn").command).toBe("yarn add -D sovereign-pdf-to-xlsx@latest");
    expect(upgradeCommandFor("local", "sovereign-pdf-to-xlsx", "bun").command).toBe("bun add -d sovereign-pdf-to-xlsx@latest");

    expect(spawnTarget("npm", ["install", "-g", "pkg@latest"], "linux")).toEqual({
      file: "npm",
      args: ["install", "-g", "pkg@latest"],
    });
    expect(spawnTarget("npm", ["install", "-g", "pkg@latest"], "win32")).toEqual({
      file: "cmd.exe",
      args: ["/d", "/s", "/c", "npm.cmd", "install", "-g", "pkg@latest"],
    });

    // Dry run never spawns
    let called = false;
    const dryRes = applyUpdate({
      packageName: "sovereign-pdf-to-xlsx",
      installMode: "global-npm",
      localManager: "npm",
      dryRun: true,
      runner: () => {
        called = true;
        return { status: 0, stdout: "", stderr: "" };
      },
    });
    expect(called).toBe(false);
    expect(dryRes.applied).toBe(false);
    expect(dryRes.dryRun).toBe(true);

    // Local install never spawns
    const localRes = applyUpdate({
      packageName: "sovereign-pdf-to-xlsx",
      installMode: "local",
      localManager: "npm",
      dryRun: false,
      runner: () => {
        called = true;
        return { status: 0, stdout: "", stderr: "" };
      },
    });
    expect(called).toBe(false);
    expect(localRes.applied).toBe(false);

    // Global install spawns and succeeds
    const calls: Array<{ file: string; args: readonly string[] }> = [];
    const okRes = applyUpdate({
      packageName: "sovereign-pdf-to-xlsx",
      installMode: "global-npm",
      localManager: "npm",
      dryRun: false,
      platform: "linux",
      runner: (file, args) => {
        calls.push({ file, args });
        return { status: 0, stdout: "ok", stderr: "" };
      },
    });
    expect(okRes.applied).toBe(true);
    expect(calls).toEqual([{ file: "npm", args: ["install", "-g", "sovereign-pdf-to-xlsx@latest"] }]);

    // Global install failure surfaces stderr or exit code
    const failRes = applyUpdate({
      packageName: "sovereign-pdf-to-xlsx",
      installMode: "global-npm",
      localManager: "npm",
      dryRun: false,
      platform: "linux",
      runner: () => ({ status: 1, stdout: "", stderr: "EACCES" }),
    });
    expect(failRes.applied).toBe(false);
    expect(failRes.error).toContain("EACCES");

    const failEmpty = applyUpdate({
      packageName: "sovereign-pdf-to-xlsx",
      installMode: "global-npm",
      localManager: "npm",
      dryRun: false,
      platform: "linux",
      runner: () => ({ status: 127, stdout: "", stderr: "  " }),
    });
    expect(failEmpty.error).toContain("exit code 127");
  });
});

describe("CLI update and check-update --apply commands", () => {
  it("rejects unknown flags and --dry-run without --apply", async () => {
    const badFlag = makeIo();
    expect((await runCli(["update", "--bogus"], badFlag.io)).exitCode).toBe(2);
    expect(badFlag.err.join("")).toContain("Unknown option for update: --bogus");

    const badDry = makeIo();
    expect((await runCli(["check-update", "--dry-run"], badDry.io)).exitCode).toBe(2);
    expect(badDry.err.join("")).toContain("--dry-run requires --apply");
  });

  it("runs update --dry-run and update --json on global installs without mutating", async () => {
    let spawned = false;
    const dry = makeIo({
      fetchImpl: mockFetchVersion("9.9.9"),
      scriptPath: "/usr/local/lib/node_modules/sovereign-pdf-to-xlsx/dist/bin.js",
      env: {},
      commandRunner: () => {
        spawned = true;
        return { status: 0, stdout: "", stderr: "" };
      },
    });
    expect((await runCli(["update", "--dry-run"], dry.io)).exitCode).toBe(0);
    expect(spawned).toBe(false);
    expect(dry.out.join("")).toContain("Dry run: would run: npm install -g sovereign-pdf-to-xlsx@latest");

    const dryJson = makeIo({
      fetchImpl: mockFetchVersion("9.9.9"),
      scriptPath: "/usr/local/lib/node_modules/sovereign-pdf-to-xlsx/dist/bin.js",
      env: {},
      commandRunner: () => ({ status: 0, stdout: "", stderr: "" }),
    });
    expect((await runCli(["check-update", "--apply", "--dry-run", "--json"], dryJson.io)).exitCode).toBe(0);
    const parsed = JSON.parse(dryJson.out.join("")) as { update?: { applied: boolean; dryRun: boolean; installMode: string } };
    expect(parsed.update?.installMode).toBe("global-npm");
    expect(parsed.update?.applied).toBe(false);
    expect(parsed.update?.dryRun).toBe(true);
  });

  it("applies global updates, handles runner errors, and refuses to mutate local/npx installs", async () => {
    const ok = makeIo({
      fetchImpl: mockFetchVersion("9.9.9"),
      scriptPath: "/usr/local/lib/node_modules/sovereign-pdf-to-xlsx/dist/bin.js",
      env: {},
      commandRunner: () => ({ status: 0, stdout: "", stderr: "" }),
    });
    expect((await runCli(["update"], ok.io)).exitCode).toBe(0);
    expect(ok.out.join("")).toContain("Updated with: npm install -g sovereign-pdf-to-xlsx@latest");

    const failText = makeIo({
      fetchImpl: mockFetchVersion("9.9.9"),
      scriptPath: "/usr/local/lib/node_modules/sovereign-pdf-to-xlsx/dist/bin.js",
      env: {},
      commandRunner: () => ({ status: 1, stdout: "", stderr: "permission denied" }),
    });
    expect((await runCli(["update"], failText.io)).exitCode).toBe(1);
    expect(failText.err.join("")).toContain("Update failed:");

    const failJson = makeIo({
      fetchImpl: mockFetchVersion("9.9.9"),
      scriptPath: "/usr/local/lib/node_modules/sovereign-pdf-to-xlsx/dist/bin.js",
      env: {},
      commandRunner: () => ({ status: 1, stdout: "", stderr: "permission denied" }),
    });
    expect((await runCli(["update", "--json"], failJson.io)).exitCode).toBe(1);
    expect(JSON.parse(failJson.out.join("")).update.error).toContain("permission denied");

    const npxCase = makeIo({
      fetchImpl: mockFetchVersion("9.9.9"),
      scriptPath: "/home/u/.npm/_npx/12345/node_modules/sovereign-pdf-to-xlsx/dist/bin.js",
      env: {},
    });
    expect((await runCli(["update"], npxCase.io)).exitCode).toBe(0);
    expect(npxCase.out.join("")).toContain("This install is not modified automatically");
    expect(npxCase.out.join("")).toContain("npx sovereign-pdf-to-xlsx@latest");

    // Up-to-date does not apply
    const upToDate = makeIo({
      fetchImpl: mockFetchVersion("0.1.0"),
      scriptPath: "/usr/local/lib/node_modules/sovereign-pdf-to-xlsx/dist/bin.js",
    });
    expect((await runCli(["update"], upToDate.io)).exitCode).toBe(0);
    expect(upToDate.out.join("")).toContain("up to date");
  });
});
