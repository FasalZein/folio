import { readFileSync, statSync } from "node:fs";

// D31: a style carries SIL OFL font files from the Google Fonts repository:
// TrueType or OpenType (sfnt) files. folio reads three facts from each when
// the style is loaded: its format, for the @font-face rule; its PostScript
// name, to match it with a font in the PDF; and its embedding flag. It keeps
// the file's bytes too (D127): every later step of the build (the @font-face
// rule, the PowerPoint file, text measuring) uses them, so each font file is
// read once per build.
export type FontFormat = "truetype" | "opentype";
export type FontFileFacts = { format: FontFormat; postScriptName: string | undefined; fsType: number; data: Uint8Array };

/** A style font file that is not a usable TrueType or OpenType font; the message is the reason. */
export class NotAFontError extends Error {}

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

// The first four bytes of a font file (OpenType spec, "Organization of an
// OpenType font"; W3C WOFF and WOFF2).
const SFNT_HEADER_BYTES = 12;
const TABLE_RECORD_BYTES = 16;
const OS2_FS_TYPE_OFFSET = 8;
const NAME_HEADER_BYTES = 6;
const NAME_RECORD_BYTES = 12;
const ONE_FONT_PER_FILE = "a style carries TrueType (.ttf) or OpenType (.otf) font files (D31)";
const SIGNATURES: Record<string, FontFormat | string> = {
  "\x00\x01\x00\x00": "truetype",
  true: "truetype",
  OTTO: "opentype",
  wOFF: `a WOFF web font file: ${ONE_FONT_PER_FILE}`,
  wOF2: `a WOFF2 web font file: ${ONE_FONT_PER_FILE}`,
  ttcf: `a font collection (.ttc): ${ONE_FONT_PER_FILE}, one font per file`,
};

type Table = { offset: number; length: number };

/**
 * Reads the bytes, the format, the PostScript name (name table, ID 6) and the
 * OS/2 fsType of a TrueType or OpenType font file. Throws NotAFontError when the
 * file is another kind of file or its tables run past its end.
 */
export function readFontFile(path: string): FontFileFacts {
  if (!statSync(path).isFile()) throw new NotAFontError("a folder, not a font file");
  const data = readFileSync(path);
  const signature = SIGNATURES[data.toString("latin1", 0, 4)];
  if (signature !== "truetype" && signature !== "opentype") throw new NotAFontError(signature ?? "not a TrueType or OpenType font file");
  const tables = tableDirectory(data);
  // The OS/2 table is checked before the name table, so a font damaged in both reports OS/2.
  const flags = fsType(data, tables.get("OS/2"));
  return { format: signature, postScriptName: postScriptName(data, tables.get("name")), fsType: flags, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
}

/** The tag of every table of a font file that readFontFile read. */
export const tableTags = (data: Uint8Array): string[] => [...tableDirectory(Buffer.from(data.buffer, data.byteOffset, data.byteLength)).keys()];

/** Every table of the font by its tag. Throws when the header, the directory or a table runs past the end of the file. */
function tableDirectory(data: Buffer): Map<string, Table> {
  if (data.length < SFNT_HEADER_BYTES) throw damaged("the file ends inside its header");
  const tableCount = data.readUInt16BE(4);
  if (SFNT_HEADER_BYTES + TABLE_RECORD_BYTES * tableCount > data.length) throw damaged("its table directory runs past the end of the file");
  const tables = new Map<string, Table>();
  for (let i = 0; i < tableCount; i++) {
    const record = SFNT_HEADER_BYTES + TABLE_RECORD_BYTES * i;
    const tag = data.toString("latin1", record, record + 4);
    const table = { offset: data.readUInt32BE(record + 8), length: data.readUInt32BE(record + 12) };
    if (table.offset + table.length > data.length) throw damaged(`its table "${tag}" runs past the end of the file`);
    tables.set(tag, table);
  }
  return tables;
}

/** The OS/2 fsType embedding flags. A font file with no OS/2 table carries no embedding restriction. */
function fsType(data: Buffer, os2: Table | undefined): number {
  if (os2 === undefined) return 0;
  if (os2.length < OS2_FS_TYPE_OFFSET + 2) throw damaged('its table "OS/2" is too short');
  return data.readUInt16BE(os2.offset + OS2_FS_TYPE_OFFSET);
}

const damaged = (reason: string) => new NotAFontError(`a damaged font file: ${reason}`);

function postScriptName(data: Buffer, table: Table | undefined): string | undefined {
  if (table === undefined) return undefined;
  const { count, strings, end, tooShort } = nameTable(data, table);
  for (let i = 0; i < count; i++) {
    const name = postScriptNameAt(data, table.offset + NAME_HEADER_BYTES + NAME_RECORD_BYTES * i, strings, end, tooShort);
    if (name !== undefined) return name;
  }
  return undefined;
}

/** The name table's record count, where its strings start and where it ends. Throws tooShort when its header or records run past its end. */
function nameTable(data: Buffer, table: Table): { count: number; strings: number; end: number; tooShort: NotAFontError } {
  const end = table.offset + table.length;
  const tooShort = damaged('its table "name" is too short');
  if (table.length < NAME_HEADER_BYTES) throw tooShort;
  const count = data.readUInt16BE(table.offset + 2);
  const strings = table.offset + data.readUInt16BE(table.offset + 4);
  if (table.offset + NAME_HEADER_BYTES + NAME_RECORD_BYTES * count > end) throw tooShort;
  return { count, strings, end, tooShort };
}

/** Unicode and Windows names are UTF-16BE; a Macintosh PostScript name is ASCII. */
const NAME_ENCODINGS: Record<number, "utf-16be" | "latin1"> = { [PLATFORM_UNICODE]: "utf-16be", [PLATFORM_WINDOWS]: "utf-16be", [PLATFORM_MAC]: "latin1" };

/**
 * The PostScript name in one name record, or undefined when the record holds
 * another name or a platform with no known encoding. Throws tooShort when its
 * string runs past the end of the name table.
 */
function postScriptNameAt(data: Buffer, record: number, strings: number, end: number, tooShort: NotAFontError): string | undefined {
  if (data.readUInt16BE(record + 6) !== POSTSCRIPT_NAME_ID) return undefined;
  const encoding = NAME_ENCODINGS[data.readUInt16BE(record)];
  const start = strings + data.readUInt16BE(record + 10);
  const length = data.readUInt16BE(record + 8);
  if (start + length > end) throw tooShort;
  if (encoding === undefined) return undefined;
  const raw = data.subarray(start, start + length);
  return encoding === "latin1" ? raw.toString("latin1") : Buffer.from(raw).swap16().toString("utf16le");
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
