/**
 * Return-of-capital and basis-adjustment detection for Form 1099-B lots.
 *
 * @packageDocumentation
 */
import { parseMoneyToCents } from "./moneyCents.js";
import { findMoneyTokens } from "./moneyTokens.js";

const ROC_PHRASES: readonly string[] = [
  "return of capital basis adjustment",
  "return of capital",
  "basis adjustment",
];

/** Mutable ROC amount shared by 1099-B lot drafts. */
export interface RocMoneyDraft {
  rocBasisAdjustmentCents?: number;
}

function isWordChar(ch: string | undefined): boolean {
  if (ch === undefined) return false;
  const lower = ch.toLowerCase();
  return (lower >= "a" && lower <= "z") || (ch >= "0" && ch <= "9");
}

function hasWholeWord(lower: string, word: string): boolean {
  let from = 0;
  while (from <= lower.length - word.length) {
    const idx = lower.indexOf(word, from);
    if (idx === -1) return false;
    if (!isWordChar(lower[idx - 1]) && !isWordChar(lower[idx + word.length])) return true;
    from = idx + 1;
  }
  return false;
}

/** True when a line is a return-of-capital or basis-adjustment annotation. */
export function isRocBasisAdjustmentLine(line: string): boolean {
  const lower = line.toLowerCase();
  if (ROC_PHRASES.some((phrase) => lower.includes(phrase))) return true;
  return hasWholeWord(lower, "roc");
}

function firstMoneyCents(line: string): number | undefined {
  const token = findMoneyTokens(line)[0];
  if (token === undefined) return undefined;
  return parseMoneyToCents(token) ?? undefined;
}

/** Captures a ROC adjustment and reports whether the line must not write cost basis. */
export function applyRocBasisAdjustment(draft: RocMoneyDraft, line: string): boolean {
  if (!isRocBasisAdjustmentLine(line)) return false;
  const roc = firstMoneyCents(line);
  if (roc !== undefined) draft.rocBasisAdjustmentCents = roc;
  return true;
}
