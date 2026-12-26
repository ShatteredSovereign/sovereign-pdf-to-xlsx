/**
 * Static OOXML package templates, styles, and worksheet XML wrapper for .xlsx emission.
 *
 * @packageDocumentation
 */
import type { ZipEntryInput } from "./zipWriter.js";

/** Ordered worksheet names in emitted workbooks. */
export const WORKBOOK_SHEET_NAMES = ["Extracted Tables", "Review Flags", "Audit Trail", "Reconciliation"] as const;

const FIRST_COL_WIDTH = 26;
const STANDARD_COL_WIDTH = 16;

/** Wraps worksheet rows in a valid SpreadsheetML worksheet document with column widths. */
export function wrapWorksheetXml(rowsXml: readonly string[], colCount: number): string {
  const colsXml = Array.from({ length: colCount }, (_, idx) => {
    const c = idx + 1;
    const width = c === 1 ? FIRST_COL_WIDTH : STANDARD_COL_WIDTH;
    return `<col min="${c}" max="${c}" width="${width}" customWidth="1"/>`;
  }).join("");
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<cols>${colsXml}</cols>` +
    `<sheetData>${rowsXml.join("")}</sheetData>` +
    `</worksheet>`
  );
}

function buildStylesXml(): string {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<numFmts count="2">` +
    `<numFmt numFmtId="164" formatCode="#,##0.00;(#,##0.00);&quot;-&quot;"/>` +
    `<numFmt numFmtId="165" formatCode="yyyy-mm-dd"/>` +
    `</numFmts>` +
    `<fonts count="3">` +
    `<font><sz val="11"/><name val="Calibri"/></font>` +
    `<font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font>` +
    `<font><b/><sz val="11"/><name val="Calibri"/></font>` +
    `</fonts>` +
    `<fills count="5">` +
    `<fill><patternFill patternType="none"/></fill>` +
    `<fill><patternFill patternType="gray125"/></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FF1F2937"/></patternFill></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FFFFF3CD"/></patternFill></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FFF8D7DA"/></patternFill></fill>` +
    `</fills>` +
    `<borders count="2">` +
    `<border><left/><right/><top/><bottom/><diagonal/></border>` +
    `<border><left/><right/><top style="thin"/><bottom style="double"/><diagonal/></border>` +
    `</borders>` +
    `<cellXfs count="9">` +
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>` +
    `<xf numFmtId="0" fontId="1" fillId="2" borderId="0" applyFont="1" applyFill="1"/>` +
    `<xf numFmtId="164" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/>` +
    `<xf numFmtId="165" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/>` +
    `<xf numFmtId="0" fontId="0" fillId="3" borderId="0" applyFill="1"/>` +
    `<xf numFmtId="0" fontId="0" fillId="4" borderId="0" applyFill="1"/>` +
    `<xf numFmtId="164" fontId="2" fillId="0" borderId="1" applyNumberFormat="1" applyFont="1" applyBorder="1"/>` +
    `<xf numFmtId="164" fontId="0" fillId="3" borderId="0" applyNumberFormat="1" applyFill="1"/>` +
    `<xf numFmtId="164" fontId="0" fillId="4" borderId="0" applyNumberFormat="1" applyFill="1"/>` +
    `</cellXfs>` +
    `</styleSheet>`
  );
}

function contentTypesXml(sheetCount: number): string {
  const overrides = Array.from({ length: sheetCount }, (_, idx) => {
    const n = idx + 1;
    return `<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`;
  }).join("");
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    overrides +
    `</Types>`
  );
}

function workbookXml(sheetNames: readonly string[]): string {
  const sheets = sheetNames
    .map((name, idx) => `<sheet name="${name}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`)
    .join("");
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets>${sheets}</sheets>` +
    `</workbook>`
  );
}

function workbookRels(sheetCount: number): string {
  const sheetRels = Array.from({ length: sheetCount }, (_, idx) => {
    const n = idx + 1;
    return `<Relationship Id="rId${n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${n}.xml"/>`;
  }).join("");
  const styleId = sheetCount + 1;
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    sheetRels +
    `<Relationship Id="rId${styleId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `</Relationships>`
  );
}

/** Builds the static OOXML package metadata and styles ZIP entries. */
export function buildStaticOoxmlEntries(sheetNames: readonly string[] = WORKBOOK_SHEET_NAMES): readonly ZipEntryInput[] {
  const rootRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;

  return [
    { name: "[Content_Types].xml", data: contentTypesXml(sheetNames.length) },
    { name: "_rels/.rels", data: rootRels },
    { name: "xl/workbook.xml", data: workbookXml(sheetNames) },
    { name: "xl/_rels/workbook.xml.rels", data: workbookRels(sheetNames.length) },
    { name: "xl/styles.xml", data: buildStylesXml() },
  ];
}
