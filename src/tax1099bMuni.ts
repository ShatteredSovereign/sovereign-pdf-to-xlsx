/**
 * Municipal and tax-exempt markers for Form 1099-B lots and section headers.
 *
 * @packageDocumentation
 */
import { findMoneyTokens } from "./moneyTokens.js";

/** Mutable municipal flag shared by lot drafts and section state. */
export interface MunicipalFlag {
  municipal?: boolean;
  isMunicipalTaxExempt?: boolean;
  description?: string;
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

/** True when text marks a municipal or tax-exempt bond lot or section. */
export function isMunicipalTaxExemptText(text: string): boolean {
  const lower = text.toLowerCase();
  if (lower.includes("tax-exempt") || lower.includes("tax exempt") || lower.includes("municipal")) return true;
  return hasWholeWord(lower, "muni");
}

function isSectionHeaderLine(line: string): boolean {
  const lower = line.toLowerCase();
  const markers = ["short-term", "short term", "long-term", "long term", "covered", "category"];
  return markers.some((marker) => lower.includes(marker)) || isMunicipalTaxExemptText(line);
}

/** Updates municipal section context from a header line. */
export function applyMunicipalSection(line: string, state: MunicipalFlag): void {
  if (findMoneyTokens(line).length >= 2) return;
  if (isMunicipalTaxExemptText(line)) {
    state.municipal = true;
    return;
  }
  if (isSectionHeaderLine(line)) state.municipal = false;
}

/** Marks a lot municipal when the row or active section is tax-exempt. */
export function applyMunicipalMarker(draft: MunicipalFlag, line: string, state: MunicipalFlag): void {
  if (state.municipal === true || isMunicipalTaxExemptText(line) || isMunicipalTaxExemptText(draft.description ?? "")) {
    draft.isMunicipalTaxExempt = true;
  }
}
