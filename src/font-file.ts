import { readFileSync } from "node:fs";

// The two facts a build check needs from a style font file (D31): its
// PostScript name, to match it with a font in the PDF, and its embedding flag.
export type FontFileFacts = { postScriptName: string | undefined; fsType: number };

// OpenType OS/2 fsType bits (OpenType spec, OS/2 table).
const FS_TYPE_RESTRICTED = 0x0002;
const FS_TYPE_PREVIEW_AND_PRINT = 0x0004;
const FS_TYPE_EDITABLE = 0x0008;
const FS_TYPE_NO_SUBSETTING = 0x0100;
const FS_TYPE_BITMAP_ONLY = 0x0200;

const POSTSCRIPT_NAME_ID = 6;
const PLATFORM_UNICODE = 0;
const PLATFORM_MAC = 1;
const PLATFORM_WINDOWS = 3;

/** Reads the PostScript name (name table, ID 6) and the OS/2 fsType of a TrueType or OpenType font file. */
export function readFontFile(path: string): FontFileFacts {
  const data = readFileSync(path);
  const tables = new Map<string, number>();
  const tableCount = data.readUInt16BE(4);
  for (let i = 0; i < tableCount; i++) {
    const record = 12 + 16 * i;
    tables.set(data.toString("latin1", record, record + 4), data.readUInt32BE(record + 8));
  }
  const os2 = tables.get("OS/2");
  // A font file with no OS/2 table carries no embedding restriction.
  const fsType = os2 === undefined ? 0 : data.readUInt16BE(os2 + 8);
  return { postScriptName: postScriptName(data, tables.get("name")), fsType };
}

function postScriptName(data: Buffer, nameTable: number | undefined): string | undefined {
  if (nameTable === undefined) return undefined;
  const count = data.readUInt16BE(nameTable + 2);
  const strings = nameTable + data.readUInt16BE(nameTable + 4);
  for (let i = 0; i < count; i++) {
    const record = nameTable + 6 + 12 * i;
    if (data.readUInt16BE(record + 6) !== POSTSCRIPT_NAME_ID) continue;
    const platform = data.readUInt16BE(record);
    const start = strings + data.readUInt16BE(record + 10);
    const raw = data.subarray(start, start + data.readUInt16BE(record + 8));
    // Unicode and Windows names are UTF-16BE; a PostScript name is ASCII.
    if (platform === PLATFORM_UNICODE || platform === PLATFORM_WINDOWS) return Buffer.from(raw).swap16().toString("utf16le");
    if (platform === PLATFORM_MAC) return raw.toString("latin1");
  }
  return undefined;
}

/**
 * Why the font's own embedding flag forbids embedding it in a PDF, or
 * undefined when it allows it. Chrome always embeds a subset, so "no
 * subsetting" and "bitmap embedding only" forbid it too.
 */
export function embeddingForbidden(fsType: number): string | undefined {
  const permissive = fsType & (FS_TYPE_PREVIEW_AND_PRINT | FS_TYPE_EDITABLE);
  if (fsType & FS_TYPE_RESTRICTED && !permissive) return "restricted licence embedding";
  if (fsType & FS_TYPE_NO_SUBSETTING) return "no subsetting";
  if (fsType & FS_TYPE_BITMAP_ONLY) return "bitmap embedding only";
  return undefined;
}
