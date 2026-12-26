/**
 * Line-oriented tax-form box extraction using integer cents.
 *
 * @packageDocumentation
 */
import { parseMoneyToCents } from "./moneyCents.js";
import type { TaxFormBox } from "./taxTypes.js";

const MONEY_RE = /(?:\(?-?\$?\d{1,3}(?:,\d{3})*(?:\.\d{2})\)?|\(?-?\$?\d+\.\d{2}\)?)/g;

/** Specification for one tax-form box. */
export interface BoxSpec {
  readonly box: string;
  readonly label: string;
  readonly needles: readonly string[];
}

function lastMoneyCents(line: string): number | undefined {
  const tokens = line.match(MONEY_RE) ?? [];
  const last = tokens[tokens.length - 1];
  if (last === undefined) return undefined;
  return parseMoneyToCents(last) ?? undefined;
}

function hasBoxToken(line: string, box: string): boolean {
  const escaped = box.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\bbox\\s*${escaped}\\b`, "i").test(line);
}

function lineMatches(line: string, spec: BoxSpec): boolean {
  const lower = line.toLowerCase();
  const labelHit = spec.needles.some((n) => lower.includes(n.toLowerCase()) && !n.toLowerCase().startsWith("box "));
  return hasBoxToken(line, spec.box) || labelHit;
}

function textAfterLabel(line: string, spec: BoxSpec): string | undefined {
  const lower = line.toLowerCase();
  for (const needle of spec.needles) {
    const idx = lower.indexOf(needle);
    if (idx === -1) continue;
    let value = line.slice(idx + needle.length).replace(/^[:\s]+/, "").trim();
    const colon = value.lastIndexOf(":");
    if (colon !== -1) value = value.slice(colon + 1).trim();
    if (value !== "") return value;
  }
  return undefined;
}

function boxFromLine(line: string, spec: BoxSpec): TaxFormBox {
  const amountCents = lastMoneyCents(line);
  const text = amountCents === undefined ? textAfterLabel(line, spec) : undefined;
  return {
    box: spec.box,
    label: spec.label,
    ...(amountCents !== undefined ? { amountCents } : {}),
    ...(text !== undefined ? { text } : {}),
  };
}

/**
 * Extracts boxes by scanning lines for box numbers or label needles.
 */
export function extractBoxes(text: string, specs: readonly BoxSpec[]): TaxFormBox[] {
  const lines = text.split(/\r?\n/);
  const found: TaxFormBox[] = [];
  for (const spec of specs) {
    const line = lines.find((ln) => lineMatches(ln, spec));
    if (line !== undefined) {
      found.push(boxFromLine(line, spec));
    }
  }
  return found;
}

/** Reads a checkbox-style yes/no token from a matching line. */
export function extractCheckbox(text: string, needle: string): string | undefined {
  const line = text.split(/\r?\n/).find((ln) => ln.toLowerCase().includes(needle));
  if (line === undefined) return undefined;
  const lower = line.toLowerCase();
  if (/\b(yes|x|checked|true)\b/.test(lower)) return "yes";
  if (/\b(no|unchecked|false)\b/.test(lower)) return "no";
  return line.trim();
}
