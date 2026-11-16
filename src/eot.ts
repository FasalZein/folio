// D42: fonts embedded in the PowerPoint file. PowerPoint for Mac and
// LibreOffice read an embedded font part (ppt/fonts/*.fntdata) as Embedded
// OpenType (EOT); LibreOffice ignores a bare TrueType file there (spike
// findings 15 and 32). This wraps a whole TrueType or OpenType font file in an
// uncompressed EOT header, version 0x00020001 (W3C EOT submission, 2008).

const EOT_VERSION = 0x00020001;
const EOT_MAGIC = 0x504c;
const DEFAULT_CHARSET = 1;
/** Header bytes up to and including Padding1. */
const FIXED_HEADER_BYTES = 82;
const PLATFORM_WINDOWS = 3;
const ENCODING_UNICODE_BMP = 1;
/** The name table IDs the header carries, in header order: family, style, version, full name. */
const HEADER_NAME_IDS = [1, 2, 5, 4] as const;
/** OS/2 fsSelection bit 0. */
const ITALIC_BIT = 1;
// OS/2 field offsets (OpenType spec, OS/2 table).
const OS2 = { weightClass: 4, fsType: 8, panose: 32, unicodeRange: 42, fsSelection: 62, codePageRange: 78 } as const;
const OS2_WITH_CODE_PAGES_BYTES = 86;
const HEAD_CHECKSUM_ADJUSTMENT = 8;
/** The OS/2 bytes the header reads: up to and including fsSelection. */
const OS2_READ_BYTES = OS2.fsSelection + 2;
const HEAD_READ_BYTES = HEAD_CHECKSUM_ADJUSTMENT + 4;

function tables(font: Uint8Array): Map<string, DataView> {
  const view = new DataView(font.buffer, font.byteOffset, font.byteLength);
  const found = new Map<string, DataView>();
  for (let i = 0; i < view.getUint16(4); i++) {
    const record = 12 + i * 16;
    const tag = String.fromCharCode(...font.subarray(record, record + 4));
    found.set(tag, new DataView(font.buffer, font.byteOffset + view.getUint32(record + 8), view.getUint32(record + 12)));
  }
  return found;
}

/** Whether the name record at this offset is the Windows Unicode (BMP) record for the name ID. */
function isWindowsUnicodeName(name: DataView, record: number, id: number): boolean {
  return name.getUint16(record) === PLATFORM_WINDOWS && name.getUint16(record + 2) === ENCODING_UNICODE_BMP && name.getUint16(record + 6) === id;
}

/** A Windows Unicode name record as UTF-16LE (the name table stores UTF-16BE), or no bytes. */
function nameUtf16le(name: DataView, id: number): Uint8Array {
  const strings = name.getUint16(4);
  for (let i = 0; i < name.getUint16(2); i++) {
    const record = 6 + i * 12;
    if (!isWindowsUnicodeName(name, record, id)) continue;
    const start = name.byteOffset + strings + name.getUint16(record + 10);
    const be = new Uint8Array(name.buffer, start, name.getUint16(record + 8));
    const le = new Uint8Array(be.length);
    for (let j = 0; j + 1 < be.length; j += 2) {
      le[j] = be[j + 1]!;
      le[j + 1] = be[j]!;
    }
    return le;
  }
  return new Uint8Array();
}

/** The tables the EOT header reads; throws when one is missing or too short. */
function headerTables(font: Uint8Array): { os2: DataView; head: DataView; name: DataView } {
  const t = tables(font);
  const os2 = t.get("OS/2");
  const head = t.get("head");
  const name = t.get("name");
  if (os2 === undefined || head === undefined || name === undefined) throw new Error("it has no OS/2, head or name table");
  if (os2.byteLength < OS2_READ_BYTES || head.byteLength < HEAD_READ_BYTES) throw new Error("its OS/2 or head table is too short");
  return { os2, head, name };
}

/**
 * The font file wrapped in an uncompressed EOT record. Throws when the file
 * lacks a table the header reads; the deck writer names the font file
 * (src/deck-pptx.ts, #80), because the style check reads fewer tables.
 */
export function toEot(font: Uint8Array): Uint8Array<ArrayBuffer> {
  const { os2, head, name } = headerTables(font);
  const names = HEADER_NAME_IDS.map((id) => nameUtf16le(name, id));
  // Each name: its size, its bytes and a padding word (none after the last); then Padding5 and RootStringSize.
  const size = FIXED_HEADER_BYTES + names.reduce((n, s) => n + 2 + s.length, 0) + 2 * (names.length - 1) + 2 + 2 + font.length;
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  let at = 0;
  const u32 = (x: number) => {
    view.setUint32(at, x >>> 0, true);
    at += 4;
  };
  const u16 = (x: number) => {
    view.setUint16(at, x, true);
    at += 2;
  };
  u32(size);
  u32(font.length);
  u32(EOT_VERSION);
  // Flags 0: no subsetting, compression or XOR.
  u32(0);
  for (let i = 0; i < 10; i++) out[at++] = os2.getUint8(OS2.panose + i);
  out[at++] = DEFAULT_CHARSET;
  out[at++] = os2.getUint16(OS2.fsSelection) & ITALIC_BIT;
  u32(os2.getUint16(OS2.weightClass));
  u16(os2.getUint16(OS2.fsType));
  u16(EOT_MAGIC);
  for (let i = 0; i < 4; i++) u32(os2.getUint32(OS2.unicodeRange + i * 4));
  for (let i = 0; i < 2; i++) u32(os2.byteLength >= OS2_WITH_CODE_PAGES_BYTES ? os2.getUint32(OS2.codePageRange + i * 4) : 0);
  u32(head.getUint32(HEAD_CHECKSUM_ADJUSTMENT));
  // Reserved1 to 4, then Padding1.
  for (let i = 0; i < 4; i++) u32(0);
  u16(0);
  names.forEach((s, i) => {
    u16(s.length);
    out.set(s, at);
    at += s.length;
    if (i < names.length - 1) u16(0);
  });
  // Padding5, then RootStringSize 0: no root string.
  u16(0);
  u16(0);
  out.set(font, at);
  return out;
}
