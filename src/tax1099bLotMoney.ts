/**
 * Labeled and positional money extraction for multi-lot Form 1099-B rows.
 *
 * @packageDocumentation
 */
import { parseMoneyToCents } from "./moneyCents.js";
import { findMoneyTokens } from "./moneyTokens.js";

/** Mutable money fields shared by 1099-B lot drafts. */
export interface LotMoneyDraft {
  proceedsCents?: number;
  basisCents?: number;
  washSaleCents?: number;
}

const PROCEEDS_PHRASES: readonly string[] = ["box 1d"];
const BASIS_PHRASES: readonly string[] = ["cost or other basis", "cost basis", "box 1e"];
const WASH_PHRASES: readonly string[] = ["wash sale", "box 1g"];

interface LabelHit {
  readonly idx: number;
  readonly len: number;
}

function isSummaryLine(line: string): boolean {
  const lower = line.toLowerCase();
  return lower.includes("total") || lower.includes("summary");
}

function isWordChar(ch: string | undefined): boolean {
  if (ch === undefined) return false;
  const lower = ch.toLowerCase();
  return (lower >= "a" && lower <= "z") || (ch >= "0" && ch <= "9");
}

function indexOfWord(lower: string, word: string): number {
  let from = 0;
  while (from <= lower.length - word.length) {
    const idx = lower.indexOf(word, from);
    if (idx === -1) return -1;
    if (!isWordChar(lower[idx - 1]) && !isWordChar(lower[idx + word.length])) return idx;
    from = idx + 1;
  }
  return -1;
}

function earlierHit(left: LabelHit | undefined, right: LabelHit | undefined): LabelHit | undefined {
  if (left === undefined) return right;
  if (right === undefined) return left;
  return right.idx < left.idx ? right : left;
}

function phraseHit(lower: string, phrases: readonly string[]): LabelHit | undefined {
  let best: LabelHit | undefined;
  for (const phrase of phrases) {
    const idx = lower.indexOf(phrase);
    if (idx === -1) continue;
    const hit = { idx, len: phrase.length };
    best = earlierHit(best, hit);
    if (best !== undefined && hit.idx === best.idx && hit.len > best.len) best = hit;
  }
  return best;
}

function wordHit(lower: string, words: readonly string[]): LabelHit | undefined {
  let best: LabelHit | undefined;
  for (const word of words) {
    const idx = indexOfWord(lower, word);
    if (idx === -1) continue;
    best = earlierHit(best, { idx, len: word.length });
  }
  return best;
}

function moneyAfterLabel(line: string, phrases: readonly string[], words: readonly string[]): number | undefined {
  const lower = line.toLowerCase();
  const hit = earlierHit(phraseHit(lower, phrases), wordHit(lower, words));
  if (hit === undefined) return undefined;
  const token = findMoneyTokens(line.slice(hit.idx + hit.len))[0];
  if (token === undefined) return undefined;
  return parseMoneyToCents(token) ?? undefined;
}

/** Assigns proceeds, basis, and wash-sale amounts found on one labeled line. */
export function applyLotMoney(draft: LotMoneyDraft, line: string): void {
  if (isSummaryLine(line)) return;
  const proceeds = moneyAfterLabel(line, PROCEEDS_PHRASES, ["proceeds"]);
  const basis = moneyAfterLabel(line, BASIS_PHRASES, ["basis", "cost"]);
  const wash = moneyAfterLabel(line, WASH_PHRASES, ["wash"]);
  if (proceeds !== undefined) draft.proceedsCents = proceeds;
  if (basis !== undefined) draft.basisCents = basis;
  if (wash !== undefined) draft.washSaleCents = wash;
}

/** Index of the first inline-lot label or money token, or the line length. */
export function inlineLotCutIndex(line: string): number {
  let cut = line.length;
  const token = findMoneyTokens(line)[0];
  if (token !== undefined) {
    const idx = line.indexOf(token);
    if (idx !== -1 && idx < cut) cut = idx;
  }
  const lower = line.toLowerCase();
  for (const word of ["proceeds", "basis", "cost", "wash", "gain", "loss"]) {
    const idx = indexOfWord(lower, word);
    if (idx !== -1 && idx < cut) cut = idx;
  }
  return cut;
}

/** Maps positional proceeds, basis, and optional wash-sale tokens onto a lot draft. */
export function assignPositionalMoney(draft: LotMoneyDraft, tokens: readonly string[]): void {
  const proceeds = parseMoneyToCents(tokens[0] ?? "");
  const basis = parseMoneyToCents(tokens[1] ?? "");
  if (proceeds !== null) draft.proceedsCents = proceeds;
  if (basis !== null) draft.basisCents = basis;
  if (tokens[2] === undefined) return;
  const wash = parseMoneyToCents(tokens[2]);
  if (wash !== null) draft.washSaleCents = wash;
}
