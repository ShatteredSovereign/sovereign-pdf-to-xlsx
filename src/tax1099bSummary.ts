/**
 * Category, subtotal, and summary-row detection for Form 1099-B statements.
 *
 * @packageDocumentation
 */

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

/** True when a line reports a statement total, category rollup, or section banner. */
export function isSummaryLine(line: string): boolean {
  const lower = line.toLowerCase();
  if (lower.includes("total") || lower.includes("summary") || lower.includes("subtotal")) return true;
  const words = lineWords(line);
  return hasCategoryOrBoxLetter(words) || isSectionBanner(words);
}
