/**
 * OOXML cell XML helpers for the workbook emitter.
 *
 * @packageDocumentation
 */
import { neutralizeSpreadsheetFormula } from "./sanitizer.js";
import type { Citation } from "./types.js";

const ALPHABET_SIZE = 26;
const ASCII_UPPER_A = 65;

/** Default unstyled cell. */
export const STYLE_DEFAULT = 0;
/** Header cell style. */
export const STYLE_HEADER = 1;
/** Currency number style. */
export const STYLE_CURRENCY = 2;
/** ISO date style. */
export const STYLE_DATE = 3;
/** Warning text fill. */
export const STYLE_WARN_TEXT = 4;
/** Error text fill. */
export const STYLE_ERR_TEXT = 5;
/** Total-row currency style. */
export const STYLE_TOTAL_CURRENCY = 6;
/** Warning currency fill. */
export const STYLE_WARN_CURRENCY = 7;
/** Error currency fill. */
export const STYLE_ERR_CURRENCY = 8;

/** Escapes XML text content and attribute values. */
export function xmlEscape(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Converts a 0-based column index into an Excel column letter (0 -> A, 26 -> AA). */
export function colIndexToLetter(index: number): string {
  let n = index + 1;
  let result = "";
  while (n > 0) {
    const rem = (n - 1) % ALPHABET_SIZE;
    result = String.fromCharCode(ASCII_UPPER_A + rem) + result;
    n = Math.floor((n - 1) / ALPHABET_SIZE);
  }
  return result;
}

/** Builds an inline-string cell after formula neutralization. */
export function makeTextCellXml(ref: string, rawText: string, style: number): string {
  const safe = xmlEscape(neutralizeSpreadsheetFormula(rawText));
  return `<c r="${ref}" t="inlineStr" s="${style}"><is><t>${safe}</t></is></c>`;
}

/** Builds a numeric cell, or an empty text cell when the value is non-finite. */
export function makeNumberCellXml(ref: string, val: number, style: number): string {
  return Number.isFinite(val) ? `<c r="${ref}" t="n" s="${style}"><v>${val}</v></c>` : makeTextCellXml(ref, "", style);
}

/** Builds a numeric cell when the value is present and finite. */
export function makeOptionalNumberXml(ref: string, val: number | undefined, numStyle: number, textStyle: number): string {
  return val !== undefined && Number.isFinite(val) ? makeNumberCellXml(ref, val, numStyle) : makeTextCellXml(ref, "", textStyle);
}

/** Builds a formula cell. */
export function makeFormulaCellXml(ref: string, formula: string, style: number): string {
  return `<c r="${ref}" s="${style}"><f>${xmlEscape(formula)}</f></c>`;
}

/** Formats an optional citation bounding box as `x,y,width,height`. */
export function formatBbox(citation?: Citation): string {
  if (citation?.bbox === undefined) return "";
  const b = citation.bbox;
  return `${b.x},${b.y},${b.width},${b.height}`;
}
