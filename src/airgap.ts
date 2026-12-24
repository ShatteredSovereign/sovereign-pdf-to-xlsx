/**
 * Least-privilege filesystem and network airgap enforcement.
 *
 * Enforces read-only containment inside intakeDir, write-only containment
 * inside outputDir (blocking traversal and symlink escapes via fs.realpath),
 * and locks outbound inference to loopback or a single HTTPS BYOK endpoint.
 *
 * @packageDocumentation
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { BLOCKED_SSRF_HOSTS, LOOPBACK_HOSTS } from "./constants.js";
import type { AirgapPolicy, AirgapValidationResult } from "./types.js";

function isSubpath(baseReal: string, candidateReal: string): boolean {
  const rel = path.relative(baseReal, candidateReal);
  if (rel === "") {
    return true;
  }
  return !rel.startsWith("..") && !path.isAbsolute(rel);
}

function hasUnsafePathChars(p: string): boolean {
  return p.length === 0 || p.includes("\0");
}

async function resolveWriteTarget(baseReal: string, targetAbs: string): Promise<string> {
  const parentDir = path.dirname(targetAbs);
  const fileName = path.basename(targetAbs);
  const realParent = await fs.realpath(parentDir);
  if (!isSubpath(baseReal, realParent)) {
    throw new Error("Target parent directory escapes airgap boundary via symlink.");
  }
  try {
    return await fs.realpath(targetAbs);
  } catch {
    return path.join(realParent, fileName);
  }
}

/**
 * Resolves and validates that targetPath stays strictly within baseDir.
 * Blocks null bytes, relative traversal, and symlink escapes via fs.realpath.
 */
async function resolveTargetByMode(
  baseReal: string,
  targetPath: string,
  mode: "read" | "write",
): Promise<string> {
  const candidateAbs = path.isAbsolute(targetPath)
    ? path.resolve(targetPath)
    : path.resolve(baseReal, targetPath);
  if (mode === "read") {
    return fs.realpath(candidateAbs);
  }
  return resolveWriteTarget(baseReal, candidateAbs);
}

/**
 * Resolves and validates that targetPath stays strictly within baseDir.
 * Blocks null bytes, relative traversal, and symlink escapes via fs.realpath.
 */
export async function resolveContainedPath(
  baseDir: string,
  targetPath: string,
  mode: "read" | "write",
): Promise<AirgapValidationResult> {
  if (hasUnsafePathChars(baseDir) || hasUnsafePathChars(targetPath)) {
    return { allowed: false, reason: "Path must be non-empty and contain no null bytes." };
  }
  try {
    const baseReal = await fs.realpath(path.resolve(baseDir));
    const resolved = await resolveTargetByMode(baseReal, targetPath, mode);
    if (!isSubpath(baseReal, resolved)) {
      return { allowed: false, reason: `Path escapes configured ${mode} boundary.` };
    }
    return { allowed: true, resolvedPath: resolved };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { allowed: false, reason: `Airgap path validation failed: ${msg}` };
  }
}

/**
 * Validates that intakeDir and outputDir are distinct, non-overlapping directories.
 */
export async function validateAirgapDirectories(
  policy: Pick<AirgapPolicy, "intakeDir" | "outputDir">,
): Promise<AirgapValidationResult> {
  try {
    const intakeReal = await fs.realpath(path.resolve(policy.intakeDir));
    const outputReal = await fs.realpath(path.resolve(policy.outputDir));
    if (intakeReal === outputReal) {
      return { allowed: false, reason: "intakeDir and outputDir must be distinct directories." };
    }
    if (isSubpath(intakeReal, outputReal)) {
      return { allowed: false, reason: "outputDir cannot be nested inside read-only intakeDir." };
    }
    return { allowed: true, resolvedPath: outputReal };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { allowed: false, reason: `Airgap directory check failed: ${msg}` };
  }
}

function isBlockedMetadataHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (BLOCKED_SSRF_HOSTS.has(lower)) {
    return true;
  }
  return lower.startsWith("169.254.") || lower.startsWith("fe80:") || lower.startsWith("[fe80:");
}

function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.toLowerCase());
}

function parseSafeUrl(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

function checkUrlBasics(parsed: URL): string | null {
  if (parsed.username !== "" || parsed.password !== "") {
    return "Credentials embedded in inference URL are forbidden.";
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return `Unsupported protocol: ${parsed.protocol}`;
  }
  if (isBlockedMetadataHost(parsed.hostname)) {
    return `Blocked metadata/SSRF host: ${parsed.hostname}`;
  }
  return null;
}

function matchesByokEndpoint(parsed: URL, allowedByok: string): AirgapValidationResult {
  const allowedParsed = parseSafeUrl(allowedByok);
  if (allowedParsed === null) {
    return { allowed: false, reason: "Configured allowedByokEndpoint is not a valid URL." };
  }
  if (allowedParsed.protocol !== "https:") {
    return { allowed: false, reason: "BYOK endpoint must use https://." };
  }
  if (isBlockedMetadataHost(allowedParsed.hostname)) {
    return { allowed: false, reason: "BYOK endpoint resolves to a blocked metadata/SSRF host." };
  }
  if (parsed.origin !== allowedParsed.origin || !parsed.pathname.startsWith(allowedParsed.pathname)) {
    return { allowed: false, reason: "Endpoint does not match the configured allowedByokEndpoint." };
  }
  return { allowed: true, normalizedUrl: parsed.toString() };
}

/**
 * Validates an outbound inference URL against the airgap network policy.
 * Permits only loopback (127.0.0.1, localhost, ::1) or the single configured HTTPS BYOK URL.
 */
export function validateInferenceEndpoint(
  endpointUrl: string,
  policy: Pick<AirgapPolicy, "localOnly" | "allowedByokEndpoint">,
): AirgapValidationResult {
  const parsed = parseSafeUrl(endpointUrl);
  if (parsed === null) {
    return { allowed: false, reason: "Inference endpoint is not a valid URL." };
  }
  const basicErr = checkUrlBasics(parsed);
  if (basicErr !== null) {
    return { allowed: false, reason: basicErr };
  }
  if (isLoopbackHost(parsed.hostname)) {
    return { allowed: true, normalizedUrl: parsed.toString() };
  }
  if (policy.localOnly === true) {
    return { allowed: false, reason: "localOnly airgap policy blocks non-loopback inference endpoints." };
  }
  if (policy.allowedByokEndpoint === undefined || policy.allowedByokEndpoint.trim() === "") {
    return { allowed: false, reason: "Non-loopback endpoint rejected: no allowedByokEndpoint configured." };
  }
  return matchesByokEndpoint(parsed, policy.allowedByokEndpoint);
}

/**
 * Returns a concise, path-safe summary of the active airgap policy for the Audit Trail sheet.
 */
export function summarizeAirgapPolicy(policy?: AirgapPolicy): string {
  if (policy === undefined) {
    return "in-memory (no filesystem I/O, loopback-only network default)";
  }
  const byokOrigin =
    policy.localOnly !== true && policy.allowedByokEndpoint !== undefined
      ? parseSafeUrl(policy.allowedByokEndpoint)?.origin
      : undefined;
  const net = byokOrigin !== undefined ? `network=loopback+byok(${byokOrigin})` : "network=loopback-only";
  return `fs=intake-ro/output-wo; ${net}`;
}
