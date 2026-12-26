/**
 * TIN validation and masking for tax-form parsers.
 *
 * Full SSNs and EINs are never emitted; only masked values leave the parser.
 *
 * @packageDocumentation
 */
import type { MaskedTin } from "./taxTypes.js";

const SSN_RE = /\b(\d{3})-?(\d{2})-?(\d{4})\b/;
const EIN_RE = /\b(\d{2})-?(\d{7})\b/;
const MASKED_SSN_RE = /\*{3}-\*{2}-(\d{4})\b/;
const MASKED_EIN_RE = /\*{2}-\*{3}(\d{4})\b/;
const DIGITS_ONLY = /\D/g;
const LABELED_SLICE_LEN = 80;

function digitsOf(raw: string): string {
  return raw.replace(DIGITS_ONLY, "");
}

/** True when a 9-digit SSN passes SSA structural checks. */
export function isValidSsn(raw: string): boolean {
  const d = digitsOf(raw);
  if (d.length !== 9) return false;
  const area = d.slice(0, 3);
  const group = d.slice(3, 5);
  const serial = d.slice(5);
  if (area === "000" || area === "666" || area.startsWith("9")) return false;
  if (group === "00" || serial === "0000") return false;
  return true;
}

/** True when a 9-digit EIN has a non-zero prefix and body. */
export function isValidEin(raw: string): boolean {
  const d = digitsOf(raw);
  if (d.length !== 9) return false;
  return d !== "000000000" && !d.startsWith("00");
}

function maskSsn(digits: string): string {
  return `***-**-${digits.slice(5)}`;
}

function maskEin(digits: string): string {
  return `**-***${digits.slice(5)}`;
}

/** Masks and validates an SSN, returning null when no 9-digit candidate exists. */
export function maskSsnValue(raw: string): MaskedTin | null {
  const d = digitsOf(raw);
  if (d.length !== 9) return null;
  return { kind: "ssn", masked: maskSsn(d), valid: isValidSsn(d) };
}

/** Masks and validates an EIN, returning null when no 9-digit candidate exists. */
export function maskEinValue(raw: string): MaskedTin | null {
  const d = digitsOf(raw);
  if (d.length !== 9) return null;
  return { kind: "ein", masked: maskEin(d), valid: isValidEin(d) };
}

function preserveMaskedSsn(text: string): MaskedTin | undefined {
  const m = MASKED_SSN_RE.exec(text);
  if (m === null || m[1] === undefined) return undefined;
  return { kind: "ssn", masked: `***-**-${m[1]}`, valid: m[1] !== "0000" };
}

function preserveMaskedEin(text: string): MaskedTin | undefined {
  const m = MASKED_EIN_RE.exec(text);
  if (m === null || m[1] === undefined) return undefined;
  return { kind: "ein", masked: `**-***${m[1]}`, valid: m[1] !== "0000" };
}

function labeledSlice(text: string, labels: readonly string[]): string | null {
  const lower = text.toLowerCase();
  for (const label of labels) {
    const idx = lower.indexOf(label);
    if (idx !== -1) {
      return text.slice(idx, idx + LABELED_SLICE_LEN);
    }
  }
  return null;
}

/** Finds and masks an SSN near employee/recipient labels, else the first SSN. */
export function findMaskedSsn(text: string): MaskedTin | undefined {
  const labeled = labeledSlice(text, ["ssn", "social security", "recipient tin", "employee"]);
  const source = labeled ?? text;
  const preserved = preserveMaskedSsn(source) ?? preserveMaskedSsn(text);
  if (preserved !== undefined) return preserved;
  const m = SSN_RE.exec(source) ?? SSN_RE.exec(text);
  if (m === null) return undefined;
  return maskSsnValue(m[0]) ?? undefined;
}

/** Finds and masks an EIN near employer/payer labels, else the first EIN. */
export function findMaskedEin(text: string): MaskedTin | undefined {
  const labeled = labeledSlice(text, ["ein", "employer identification", "payer tin", "federal id"]);
  const source = labeled ?? text;
  const preserved = preserveMaskedEin(source) ?? preserveMaskedEin(text);
  if (preserved !== undefined) return preserved;
  const m = EIN_RE.exec(source) ?? EIN_RE.exec(text);
  if (m === null) return undefined;
  return maskEinValue(m[0]) ?? undefined;
}
