/**
 * Linear-time accounting money-token scanner.
 *
 * Walks the input once with bounded digit reads so matching stays linear
 * even on long runs of digits.
 *
 * @packageDocumentation
 */

function isDigitChar(ch: string | undefined): boolean {
  return ch !== undefined && ch >= "0" && ch <= "9";
}

function readPlainDigits(text: string, start: number): number {
  let i = start;
  while (isDigitChar(text[i])) i += 1;
  return i;
}

function readLeadDigits(text: string, start: number): number {
  let i = start;
  let lead = 0;
  while (lead < 3 && isDigitChar(text[i])) {
    i += 1;
    lead += 1;
  }
  return i;
}

function isCommaGroup(text: string, start: number): boolean {
  return text[start] === "," && isDigitChar(text[start + 1]) && isDigitChar(text[start + 2]) && isDigitChar(text[start + 3]);
}

function readGroupedDigits(text: string, start: number): number | null {
  if (!isDigitChar(text[start])) return null;
  let i = readLeadDigits(text, start);
  let groups = 0;
  while (isCommaGroup(text, i)) {
    i += 4;
    groups += 1;
  }
  return groups > 0 ? i : null;
}

function readMoneyPrefix(text: string, start: number): number {
  let i = start;
  if (text[i] === "(") i += 1;
  if (text[i] === "-") i += 1;
  if (text[i] === "$") i += 1;
  return i;
}

function centsEnd(text: string, intEnd: number): number | null {
  if (text[intEnd] !== "." || !isDigitChar(text[intEnd + 1]) || !isDigitChar(text[intEnd + 2])) {
    return null;
  }
  const afterCents = intEnd + 3;
  return text[afterCents] === ")" ? afterCents + 1 : afterCents;
}

function matchMoneyAt(text: string, start: number): number | null {
  const numStart = readMoneyPrefix(text, start);
  const grouped = readGroupedDigits(text, numStart);
  if (grouped !== null) {
    const groupedEnd = centsEnd(text, grouped);
    if (groupedEnd !== null) return groupedEnd;
  }
  const plain = readPlainDigits(text, numStart);
  if (plain === numStart) return null;
  return centsEnd(text, plain);
}

/** Finds accounting money tokens in left-to-right, non-overlapping order. */
export function findMoneyTokens(text: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  while (i < text.length) {
    const end = matchMoneyAt(text, i);
    if (end === null) {
      i += 1;
      continue;
    }
    tokens.push(text.slice(i, end));
    i = end;
  }
  return tokens;
}
