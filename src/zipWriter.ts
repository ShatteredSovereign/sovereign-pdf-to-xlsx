/**
 * Zero-dependency pure-TypeScript ZIP archive writer and reader using node:zlib.
 *
 * Produces deterministic, spec-compliant ZIP containers for OOXML (.xlsx) files.
 *
 * @packageDocumentation
 */
import * as zlib from "node:zlib";

/** A single file entry to store inside a ZIP archive. */
export interface ZipEntryInput {
  /** Forward-slash archive path (e.g., "xl/workbook.xml"). */
  readonly name: string;
  /** File bytes or UTF-8 string content. */
  readonly data: Uint8Array | string;
}

const CRC_TABLE_SIZE = 256;
const CRC_BITS_PER_BYTE = 8;
const CRC_POLY = 0xedb88320;
const CRC_INIT = 0xffffffff;
const BYTE_MASK = 0xff;
const U16_MASK = 0xffff;

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const ZIP_VERSION_20 = 20;
const UTF8_FLAG = 0x0800;
const METHOD_DEFLATE = 8;
const DOS_TIME = 0x0000;
const DOS_DATE = 0x5c21;

const LOCAL_HDR_SIZE = 30;
const CENTRAL_HDR_SIZE = 46;
const EOCD_SIZE = 22;

const OFF_SIG = 0;
const OFF_LOCAL_VER = 4;
const OFF_LOCAL_FLAG = 6;
const OFF_LOCAL_METHOD = 8;
const OFF_LOCAL_TIME = 10;
const OFF_LOCAL_DATE = 12;
const OFF_LOCAL_CRC = 14;
const OFF_LOCAL_COMP = 18;
const OFF_LOCAL_RAW = 22;
const OFF_LOCAL_NAMELEN = 26;
const OFF_LOCAL_EXTRALEN = 28;

const OFF_CD_VER_MADE = 4;
const OFF_CD_VER_NEED = 6;
const OFF_CD_FLAG = 8;
const OFF_CD_METHOD = 10;
const OFF_CD_TIME = 12;
const OFF_CD_DATE = 14;
const OFF_CD_CRC = 16;
const OFF_CD_COMP = 20;
const OFF_CD_RAW = 24;
const OFF_CD_NAMELEN = 28;
const OFF_CD_EXTRALEN = 30;
const OFF_CD_COMMENTLEN = 32;
const OFF_CD_DISK = 34;
const OFF_CD_INTATTR = 36;
const OFF_CD_EXTATTR = 38;
const OFF_CD_LOCALOFF = 42;

const OFF_EOCD_DISK = 4;
const OFF_EOCD_CDDISK = 6;
const OFF_EOCD_ENTRIES_DISK = 8;
const OFF_EOCD_ENTRIES_TOTAL = 10;
const OFF_EOCD_CDSIZE = 12;
const OFF_EOCD_CDOFF = 16;
const OFF_EOCD_COMMENTLEN = 20;

const CRC_TABLE = buildCrc32Table();

function buildCrc32Table(): Uint32Array {
  const table = new Uint32Array(CRC_TABLE_SIZE);
  for (let i = 0; i < CRC_TABLE_SIZE; i += 1) {
    let c = i;
    for (let k = 0; k < CRC_BITS_PER_BYTE; k += 1) {
      c = (c & 1) !== 0 ? CRC_POLY ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
}

/** Computes standard IEEE 802.3 CRC-32 over a byte array. */
export function computeCrc32(bytes: Uint8Array): number {
  let crc = CRC_INIT;
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i] ?? 0;
    const entry = CRC_TABLE[(crc ^ b) & BYTE_MASK] ?? 0;
    crc = entry ^ (crc >>> CRC_BITS_PER_BYTE);
  }
  return (crc ^ CRC_INIT) >>> 0;
}

function writeU16(view: DataView, offset: number, val: number): void {
  view.setUint16(offset, val & U16_MASK, true);
}

function writeU32(view: DataView, offset: number, val: number): void {
  view.setUint32(offset, val >>> 0, true);
}

interface PreparedEntry {
  readonly nameBytes: Uint8Array;
  readonly compressed: Uint8Array;
  readonly crc: number;
  readonly rawSize: number;
  readonly localOffset: number;
}

function buildLocalHeader(entry: PreparedEntry): Uint8Array {
  const buf = new Uint8Array(LOCAL_HDR_SIZE + entry.nameBytes.length);
  const v = new DataView(buf.buffer);
  writeU32(v, OFF_SIG, SIG_LOCAL);
  writeU16(v, OFF_LOCAL_VER, ZIP_VERSION_20);
  writeU16(v, OFF_LOCAL_FLAG, UTF8_FLAG);
  writeU16(v, OFF_LOCAL_METHOD, METHOD_DEFLATE);
  writeU16(v, OFF_LOCAL_TIME, DOS_TIME);
  writeU16(v, OFF_LOCAL_DATE, DOS_DATE);
  writeU32(v, OFF_LOCAL_CRC, entry.crc);
  writeU32(v, OFF_LOCAL_COMP, entry.compressed.length);
  writeU32(v, OFF_LOCAL_RAW, entry.rawSize);
  writeU16(v, OFF_LOCAL_NAMELEN, entry.nameBytes.length);
  writeU16(v, OFF_LOCAL_EXTRALEN, 0);
  buf.set(entry.nameBytes, LOCAL_HDR_SIZE);
  return buf;
}

function buildCentralHeader(e: PreparedEntry): Uint8Array {
  const buf = new Uint8Array(CENTRAL_HDR_SIZE + e.nameBytes.length);
  const v = new DataView(buf.buffer);
  writeU32(v, OFF_SIG, SIG_CENTRAL);
  writeU16(v, OFF_CD_VER_MADE, ZIP_VERSION_20);
  writeU16(v, OFF_CD_VER_NEED, ZIP_VERSION_20);
  writeU16(v, OFF_CD_FLAG, UTF8_FLAG);
  writeU16(v, OFF_CD_METHOD, METHOD_DEFLATE);
  writeU16(v, OFF_CD_TIME, DOS_TIME);
  writeU16(v, OFF_CD_DATE, DOS_DATE);
  writeU32(v, OFF_CD_CRC, e.crc);
  writeU32(v, OFF_CD_COMP, e.compressed.length);
  writeU32(v, OFF_CD_RAW, e.rawSize);
  writeU16(v, OFF_CD_NAMELEN, e.nameBytes.length);
  writeU16(v, OFF_CD_EXTRALEN, 0);
  writeU16(v, OFF_CD_COMMENTLEN, 0);
  writeU16(v, OFF_CD_DISK, 0);
  writeU16(v, OFF_CD_INTATTR, 0);
  writeU32(v, OFF_CD_EXTATTR, 0);
  writeU32(v, OFF_CD_LOCALOFF, e.localOffset);
  buf.set(e.nameBytes, CENTRAL_HDR_SIZE);
  return buf;
}

function buildEocd(entryCount: number, centralSize: number, centralOffset: number): Uint8Array {
  const buf = new Uint8Array(EOCD_SIZE);
  const v = new DataView(buf.buffer);
  writeU32(v, OFF_SIG, SIG_EOCD);
  writeU16(v, OFF_EOCD_DISK, 0);
  writeU16(v, OFF_EOCD_CDDISK, 0);
  writeU16(v, OFF_EOCD_ENTRIES_DISK, entryCount);
  writeU16(v, OFF_EOCD_ENTRIES_TOTAL, entryCount);
  writeU32(v, OFF_EOCD_CDSIZE, centralSize);
  writeU32(v, OFF_EOCD_CDOFF, centralOffset);
  writeU16(v, OFF_EOCD_COMMENTLEN, 0);
  return buf;
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) {
    total += p.length;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

/**
 * Builds a deterministic, deflated ZIP archive from the given entries.
 */
export function createZipBuffer(entries: readonly ZipEntryInput[]): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const prepared: PreparedEntry[] = [];
  let offset = 0;

  for (const entry of entries) {
    const raw = typeof entry.data === "string" ? encoder.encode(entry.data) : entry.data;
    const nameBytes = encoder.encode(entry.name);
    const compressed = new Uint8Array(zlib.deflateRawSync(raw));
    const crc = computeCrc32(raw);
    const prep: PreparedEntry = { nameBytes, compressed, crc, rawSize: raw.length, localOffset: offset };
    const header = buildLocalHeader(prep);
    prepared.push(prep);
    localParts.push(header, compressed);
    offset += header.length + compressed.length;
  }

  const centralParts = prepared.map((e) => buildCentralHeader(e));
  let centralSize = 0;
  for (const cp of centralParts) {
    centralSize += cp.length;
  }
  const eocd = buildEocd(prepared.length, centralSize, offset);
  return concatBytes([...localParts, ...centralParts, eocd]);
}

function findEocdOffset(buf: Uint8Array): number {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  for (let i = buf.length - EOCD_SIZE; i >= 0; i -= 1) {
    if (view.getUint32(i, true) === SIG_EOCD) {
      return i;
    }
  }
  throw new Error("Invalid ZIP archive: EOCD signature not found.");
}

/**
 * Reads and inflates all entries from a ZIP archive produced by {@link createZipBuffer}.
 */
export function readZipEntries(buf: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const eocdPos = findEocdOffset(buf);
  const count = view.getUint16(eocdPos + OFF_EOCD_ENTRIES_TOTAL, true);
  let cdPos = view.getUint32(eocdPos + OFF_EOCD_CDOFF, true);
  const decoder = new TextDecoder("utf-8");
  const out = new Map<string, Uint8Array>();

  for (let i = 0; i < count; i += 1) {
    const method = view.getUint16(cdPos + OFF_CD_METHOD, true);
    const compSize = view.getUint32(cdPos + OFF_CD_COMP, true);
    const nameLen = view.getUint16(cdPos + OFF_CD_NAMELEN, true);
    const extraLen = view.getUint16(cdPos + OFF_CD_EXTRALEN, true);
    const commentLen = view.getUint16(cdPos + OFF_CD_COMMENTLEN, true);
    const localOffset = view.getUint32(cdPos + OFF_CD_LOCALOFF, true);
    const name = decoder.decode(buf.subarray(cdPos + CENTRAL_HDR_SIZE, cdPos + CENTRAL_HDR_SIZE + nameLen));
    const localExtraLen = view.getUint16(localOffset + OFF_LOCAL_EXTRALEN, true);
    const dataStart = localOffset + LOCAL_HDR_SIZE + nameLen + localExtraLen;
    const compSlice = buf.subarray(dataStart, dataStart + compSize);
    const data = method === METHOD_DEFLATE ? new Uint8Array(zlib.inflateRawSync(compSlice)) : compSlice;
    out.set(name, data);
    cdPos += CENTRAL_HDR_SIZE + nameLen + extraLen + commentLen;
  }
  return out;
}
