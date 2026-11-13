// Wraps a TrueType file in an uncompressed Embedded OpenType (EOT) header, version 0x00020001
// (W3C EOT submission, 2008). LibreOffice reads embedded .pptx fonts (ppt/fonts/*.fntdata) as EOT
// through libeot; a raw TrueType file there is ignored (NOTE.md finding 15).
const EOT_VERSION = 0x00020001;
const EOT_MAGIC = 0x504c;
const DEFAULT_CHARSET = 1;
const WINDOWS_PLATFORM = 3;
const UNICODE_BMP_ENCODING = 1;
const NAME_IDS = { family: 1, style: 2, full: 4, version: 5 } as const;
const ITALIC_BIT = 1; // OS/2 fsSelection bit 0

function tables(font: Uint8Array): Map<string, DataView> {
  const v = new DataView(font.buffer, font.byteOffset, font.byteLength);
  const out = new Map<string, DataView>();
  for (let i = 0; i < v.getUint16(4); i++) {
    const rec = 12 + i * 16;
    const tag = String.fromCharCode(...font.subarray(rec, rec + 4));
    out.set(tag, new DataView(font.buffer, font.byteOffset + v.getUint32(rec + 8), v.getUint32(rec + 12)));
  }
  return out;
}

/** Name record bytes (Windows, Unicode BMP, any language: first match), UTF-16BE as stored. */
function nameBytes(name: DataView, id: number): Uint8Array {
  const count = name.getUint16(2);
  const strings = name.getUint16(4);
  for (let j = 0; j < count; j++) {
    const r = 6 + j * 12;
    if (name.getUint16(r) === WINDOWS_PLATFORM && name.getUint16(r + 2) === UNICODE_BMP_ENCODING && name.getUint16(r + 6) === id) {
      const len = name.getUint16(r + 8);
      return new Uint8Array(name.buffer, name.byteOffset + strings + name.getUint16(r + 10), len);
    }
  }
  return new Uint8Array();
}

export function ttfToEot(font: Uint8Array): Uint8Array<ArrayBuffer> {
  const t = tables(font);
  const os2 = t.get("OS/2"), head = t.get("head"), name = t.get("name");
  if (!os2 || !head || !name) throw new Error("font has no OS/2, head or name table");
  // EOT strings are UTF-16LE; the name table stores UTF-16BE.
  const le = (be: Uint8Array) => { const o = new Uint8Array(be.length); for (let i = 0; i + 1 < be.length; i += 2) { o[i] = be[i + 1]!; o[i + 1] = be[i]!; } return o; };
  const names = [NAME_IDS.family, NAME_IDS.style, NAME_IDS.version, NAME_IDS.full].map((id) => le(nameBytes(name, id)));
  const fixed = 82; // header bytes up to and including Padding1
  const size = fixed + names.reduce((n, s) => n + 2 + s.length + 2, 0) + 2 + font.length; // each name: size + bytes + padding; RootStringSize
  const out = new Uint8Array(size);
  const v = new DataView(out.buffer);
  let at = 0;
  const u32 = (x: number) => { v.setUint32(at, x >>> 0, true); at += 4; };
  const u16 = (x: number) => { v.setUint16(at, x, true); at += 2; };
  const u8 = (x: number) => { v.setUint8(at, x); at += 1; };
  u32(size); u32(font.length); u32(EOT_VERSION); u32(0); // Flags 0: no subsetting, compression or XOR
  for (let i = 0; i < 10; i++) u8(os2.getUint8(32 + i)); // PANOSE
  u8(DEFAULT_CHARSET);
  u8(os2.getUint16(62) & ITALIC_BIT);
  u32(os2.getUint16(4)); // usWeightClass
  u16(os2.getUint16(8)); // fsType
  u16(EOT_MAGIC);
  for (let i = 0; i < 4; i++) u32(os2.getUint32(42 + i * 4)); // ulUnicodeRange1-4
  for (let i = 0; i < 2; i++) u32(os2.byteLength >= 86 ? os2.getUint32(78 + i * 4) : 0); // ulCodePageRange1-2
  u32(head.getUint32(8)); // checkSumAdjustment
  for (let i = 0; i < 4; i++) u32(0); // Reserved1-4
  u16(0); // Padding1
  for (const [i, s] of names.entries()) {
    u16(s.length); out.set(s, at); at += s.length;
    if (i < names.length - 1) u16(0); // Padding2-4
  }
  u16(0); // Padding5
  u16(0); // RootStringSize: no root string
  out.set(font, at);
  return out;
}
