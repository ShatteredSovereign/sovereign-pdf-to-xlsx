/**
 * Command handler for `whats-new`: local first-launch notes and full release notes.
 * Reads CHANGELOG.md from disk and a local state file. Zero network calls.
 *
 * @packageDocumentation
 */

import * as os from "node:os";
import { PACKAGE_VERSION } from "./constants.js";
import { changelogDeltaHasNotes, computeChangelogDelta } from "./changelogDelta.js";
import { formatChangelogDelta } from "./changelogFormat.js";
import { readLocalChangelogMarkdown } from "./changelogLoad.js";
import {
  isVaultPath,
  markVersionSeen,
  readLastSeenVersion,
  resolveWhatsNewStatePath,
  shouldShowWhatsNew,
} from "./whatsNewState.js";
import type { CliIo, CliResult } from "./types.js";

const ALLOWED_FLAGS: ReadonlySet<string> = new Set(["--json", "--all", "--peek"]);

interface WhatsNewFlags {
  readonly json: boolean;
  readonly all: boolean;
  readonly peek: boolean;
  readonly error?: string;
}

interface WhatsNewView {
  readonly delta: ReturnType<typeof computeChangelogDelta>;
  readonly show: boolean;
  readonly version: string;
}

/**
 * Handle `whats-new [--all] [--peek] [--json]`.
 * Shows unseen notes after an update, or the full local changelog with `--all`.
 */
export function handleWhatsNewCommand(args: readonly string[], io: CliIo): CliResult {
  const flags = parseWhatsNewFlags(args);
  if (flags.error !== undefined) {
    io.stderr(flags.error + "\n");
    return { exitCode: 2 };
  }
  return emitWhatsNew(flags, io);
}

function parseWhatsNewFlags(args: readonly string[]): WhatsNewFlags {
  const unknown = args.find((arg) => !ALLOWED_FLAGS.has(arg));
  const flags = new Set(args);
  const parsed = { json: flags.has("--json"), all: flags.has("--all"), peek: flags.has("--peek") };
  if (unknown !== undefined) return { ...parsed, error: `Unknown option for whats-new: ${unknown}` };
  return parsed;
}

function emitWhatsNew(flags: WhatsNewFlags, io: CliIo): CliResult {
  const statePath = resolveStatePath(io);
  if (isVaultPath(statePath)) {
    io.stderr("Refusing to read or write What's New state inside a vault path.\n");
    return { exitCode: 1 };
  }
  const delta = computeChangelogDelta(loadMarkdown(io), fromVersionFor(flags, statePath), PACKAGE_VERSION);
  const show = flags.all || shouldShowWhatsNew(statePath, PACKAGE_VERSION);
  writeWhatsNewOutput(flags, io, { delta, show, version: PACKAGE_VERSION });
  persistSeenVersion(flags, show, statePath, PACKAGE_VERSION);
  return { exitCode: 0 };
}

function loadMarkdown(io: CliIo): string {
  return io.changelogMarkdown ?? readLocalChangelogMarkdown(io.scriptPath, io.cwd ?? "") ?? "";
}

function fromVersionFor(flags: WhatsNewFlags, statePath: string): string {
  if (flags.all) return "0.0.0";
  return readLastSeenVersion(statePath) ?? "0.0.0";
}

function persistSeenVersion(flags: WhatsNewFlags, show: boolean, statePath: string, version: string): void {
  if (!show || flags.peek) return;
  markVersionSeen(statePath, version);
}

function resolveStatePath(io: CliIo): string {
  if (io.statePath !== undefined && io.statePath.trim() !== "") return io.statePath;
  return resolveWhatsNewStatePath(io.env ?? {}, io.homedir ?? os.homedir());
}

function writeWhatsNewOutput(flags: WhatsNewFlags, io: CliIo, view: WhatsNewView): void {
  if (flags.json) {
    io.stdout(JSON.stringify({ show: view.show, version: view.version, delta: view.delta }, null, 2) + "\n");
    return;
  }
  if (!view.show) {
    io.stdout("No unseen release notes.\n");
    return;
  }
  if (!changelogDeltaHasNotes(view.delta) && !flags.all) {
    io.stdout(`What's New (v${view.version})\n\nNo documented changes in this range.\n`);
    return;
  }
  io.stdout(formatChangelogDelta(view.delta, { format: "text" }));
}
