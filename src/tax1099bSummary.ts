/**
 * Category, subtotal, and summary-row detection for Form 1099-B statements.
 *
 * @packageDocumentation
 */
import { collectDates } from "./bankDateMatch.js";
import { findMoneyTokens } from "./moneyTokens.js";

const BANNER_WORDS: ReadonlySet<string> = new Set([
  "short",
  "term",
  "long",
  "covered",
  "noncovered",
  "non",
  "transactions",
  "transaction",
  "securities",
  "security",
  "from",
  "sales",
  "sale",
  "broker",
  "and",
  "exchange",
  "barter",
  "form",
  "b",
  "category",
  "box",
  "part",
  "section",
  "grand",
  "net",
  "for",
  "which",
  "basis",
  "is",
  "reported",
  "to",
  "the",
  "irs",
  "not",
]);

const CATEGORY_LETTERS: ReadonlySet<string> = new Set(["a", "b", "c", "d", "e", "f"]);
const SECTION_MARKERS: ReadonlySet<string> = new Set(["short", "long", "covered", "noncovered", "category"]);
const TOTAL_LEAD_WORDS: ReadonlySet<string> = new Set(["total", "subtotal", "summary"]);
const TOTAL_PHRASES: readonly string[] = [
  "short-term total",
  "short term total",
  "long-term total",
  "long term total",
  "total short-term",
  "total short term",
  "total long-term",
  "total long term",
  "category total",
  "year-end summary",
  "year end summary",
];

/** Ordered money columns on a 1099-B summary or lot table. */
export type SummaryMoneyCol = "proceeds" | "basis" | "discount" | "wash" | "gain";

function isTokenChar(ch: string): boolean {
  return (ch >= "a" && ch <= "z") || (ch >= "0" && ch <= "9");
}

function lineWords(line: string): string[] {
  const words: string[] = [];
  let current = "";
  for (const ch of line.toLowerCase()) {
    if (isTokenChar(ch)) current += ch;
    else if (current !== "") {
      words.push(current);
      current = "";
    }
  }
  if (current !== "") words.push(current);
  return words;
}

function hasCategoryOrBoxLetter(words: readonly string[]): boolean {
  for (let i = 0; i < words.length - 1; i += 1) {
    const head = words[i];
    const next = words[i + 1];
    if ((head === "category" || head === "box") && next !== undefined && CATEGORY_LETTERS.has(next)) {
      return true;
    }
  }
  return false;
}

function hasSectionMarker(words: readonly string[]): boolean {
  return words.some((word) => SECTION_MARKERS.has(word));
}

function isNumericToken(word: string): boolean {
  for (const ch of word) {
    if (ch < "0" || ch > "9") return false;
  }
  return word !== "";
}

function isSectionBanner(words: readonly string[]): boolean {
  const labels = words.filter((word) => !isNumericToken(word));
  if (labels.length === 0 || !hasSectionMarker(labels)) return false;
  return labels.every((word) => BANNER_WORDS.has(word) || CATEGORY_LETTERS.has(word));
}

function hasLotIdentity(line: string): boolean {
  const dates = collectDates(line).length;
  const money = findMoneyTokens(line).length;
  if (dates >= 2 && money >= 2) return true;
  const lower = line.toLowerCase();
  return lower.includes("cusip") || lower.includes("description of property") || lower.includes("box 1a");
}

function startsWithTotalLabel(words: readonly string[]): boolean {
  const first = words[0];
  if (first !== undefined && TOTAL_LEAD_WORDS.has(first)) return true;
  const second = words[1];
  return (first === "grand" || first === "net") && second === "total";
}

function hasTotalPhrase(line: string): boolean {
  const lower = line.toLowerCase();
  return TOTAL_PHRASES.some((phrase) => lower.includes(phrase));
}

function isTotalOrSummaryLabel(line: string, words: readonly string[]): boolean {
  if (startsWithTotalLabel(words) || hasTotalPhrase(line)) return true;
  return words.includes("summary") && !hasLotIdentity(line);
}

/** True when a line reports a statement total, category rollup, or section banner. */
export function isSummaryLine(line: string): boolean {
  if (hasLotIdentity(line)) return false;
  const words = lineWords(line);
  return isTotalOrSummaryLabel(line, words) || hasCategoryOrBoxLetter(words) || isSectionBanner(words);
}

function phraseIndex(lower: string, phrases: readonly string[]): number {
  let best = -1;
  for (const phrase of phrases) {
    const idx = lower.indexOf(phrase);
    if (idx === -1) continue;
    if (best === -1 || idx < best) best = idx;
  }
  return best;
}

function pushColumn(seen: Set<SummaryMoneyCol>, col: SummaryMoneyCol, idx: number, hits: { col: SummaryMoneyCol; idx: number }[]): void {
  if (idx === -1 || seen.has(col)) return;
  seen.add(col);
  hits.push({ col, idx });
}

/** Reads proceeds/basis/discount/wash/gain column order from a header line. */
export function readMoneyColumns(line: string): SummaryMoneyCol[] | undefined {
  if (findMoneyTokens(line).length > 0) return undefined;
  const lower = line.toLowerCase();
  const hits: { col: SummaryMoneyCol; idx: number }[] = [];
  const seen = new Set<SummaryMoneyCol>();
  pushColumn(seen, "proceeds", phraseIndex(lower, ["proceeds", "1d"]), hits);
  pushColumn(seen, "basis", phraseIndex(lower, ["cost or other basis", "cost basis", "basis", "1e"]), hits);
  pushColumn(seen, "discount", phraseIndex(lower, ["market discount", "accrued market", "1f"]), hits);
  pushColumn(seen, "wash", phraseIndex(lower, ["wash sale", "wash", "1g"]), hits);
  pushColumn(seen, "gain", phraseIndex(lower, ["gain/loss", "gain or loss", "gain"]), hits);
  if (hits.length < 2) return undefined;
  hits.sort((left, right) => left.idx - right.idx);
  return hits.map((hit) => hit.col);
}
