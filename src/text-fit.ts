import { parse, type Font, type Glyph } from "opentype.js";
import { FolioError } from "./errors";
import { tableTags } from "./font-file";

// D42, T4: text fit from font metrics. The line count PowerPoint gives a text
// box is predicted from the real font file, never from Chrome (D11). The text
// fit build check (src/build-checks.ts) compares it with the line count in the
// Chrome render. The spike measured both in PowerPoint (spike/pptx/NOTE.md
// findings 16 and 34): the raw advances gave PowerPoint's count, and 3 percent
// wider advances gave one box a line too many. So the width is not widened.
//
// #61 measured Microsoft PowerPoint 16.115 for Mac on text near a line break
// (report: ~/.pi/artifacts/worker/folio-61-pptx-text-fit/report.md):
// - kerning: PowerPoint pair-kerns with the font's GPOS kern values, as Chrome
//   does, on runs at or above their kern size; the writer makes every run kerned
//   (src/pptx-ts-writer.ts), so the prediction kerns every run, tracked or not;
// - ligatures: PowerPoint joins the font's standard ligatures (fi, fl, ff, ffi,
//   ffl), as Chrome does, so the prediction measures the ligature glyphs; with
//   letter spacing Chrome joins none, so neither does the prediction;
// - soft hyphen (U+00AD): PowerPoint breaks a long word there and draws a
//   hyphen; a deck source drops every soft hyphen (D87, parseDeck in
//   src/deck.ts), so no slide text the prediction sees holds one;
// - tracking: PowerPoint adds the letter spacing (spc) after every character.
//
// D123: a bold run (markdown bold, or every run of a role of weight 600 or
// more) is measured with the bold face: the font file's weight axis at 700,
// the weight a bold flag asks for. A file with no weight axis is measured
// with its own advances (PowerPoint draws a synthetic bold from it). This is
// not yet measured in PowerPoint (#94).

/** One text box of a slide, as the PowerPoint file holds it. */
export type TextBox = {
  slide: number;
  region: string;
  /** Each paragraph as its runs; a hard break is a "\n" at the start of a run's text. */
  paragraphs: readonly (readonly FitRun[])[];
  family: string;
  /** The upright font file of the family that the PowerPoint file embeds. */
  font: FontSource;
  sizePt: number;
  lineSpacingPt: number;
  /** Letter spacing after every character, in points: the role's tracking. */
  charSpacingPt: number;
  /** The width of the box, which has zero insets (D42). */
  widthPt: number;
};

/** A run of a paragraph as PowerPoint draws it: its text, and whether it is bold (D123). */
export type FitRun = { readonly text: string; readonly bold: boolean };

/** The predicted line count of one text box. */
export type TextBoxLines = { slide: number; region: string; lines: number };

/** A line breaks only at a space; a no-break space (U+00A0) holds its words together. */
const BREAKABLE_SPACE = " ";
/** The weight a bold run is drawn at on a font file's weight axis (D123): the usual bold. */
const BOLD_WEIGHT = 700;

/** The OpenType script and language whose standard ligatures (liga) apply to Latin text. */
const LIGATURE_SCRIPT = "latn";
const LIGATURE_LANGUAGE = "dflt";

type Ligature = { sub: readonly number[]; by: number };

/** The parts of a font file the prediction reads: glyphs, GPOS pair kerning and the standard ligatures. */
class FontShaper {
  private readonly ligatures: readonly Ligature[];
  /** The advance width change of the bold face, by glyph; none: the file has no weight axis with HVAR. */
  private readonly boldAdjustment: ((glyph: Glyph) => number) | undefined;
  constructor(private readonly font: Font) {
    const variation = font.variation;
    const hasWeightAxis = font.tables.fvar?.axes.some((axis) => axis.tag === "wght") === true && font.tables.hvar !== undefined;
    // getVariableAdjustment, not glyph transforms: opentype.js's getTransform overwrites the shared glyph's advance width.
    this.boldAdjustment = hasWeightAxis && variation !== undefined ? (glyph) => Math.round(variation.process.getVariableAdjustment(glyph.index, "hvar", "advanceWidth", { wght: BOLD_WEIGHT })) : undefined;
    // Longest first, so "ffi" joins before "ff".
    this.ligatures = [...font.substitution.getLigatures("liga", LIGATURE_SCRIPT, LIGATURE_LANGUAGE)].sort((a, b) => b.sub.length - a.sub.length);
  }

  private glyphs(text: string, ligate: boolean): Glyph[] {
    const glyphs = [...text].map((ch) => this.font.charToGlyph(ch));
    if (!ligate) return glyphs;
    const out: Glyph[] = [];
    for (let i = 0; i < glyphs.length; ) {
      const ligature = this.ligatures.find(({ sub }) => sub.every((index, k) => glyphs[i + k]?.index === index));
      if (ligature === undefined) {
        out.push(glyphs[i++]!);
      } else {
        out.push(this.font.glyphs.get(ligature.by));
        i += ligature.sub.length;
      }
    }
    return out;
  }

  /** True when the font maps the character to a glyph other than .notdef (glyph 0). */
  holds(character: string): boolean {
    return this.font.charToGlyph(character).index !== 0;
  }

  /** The width of one line of text, in points: advances (of the bold face when bold), pair kerning, and the letter spacing after every character. */
  widthPt(text: string, sizePt: number, charSpacingPt: number, bold = false): number {
    const glyphs = this.glyphs(text, charSpacingPt === 0);
    const adjust = bold ? this.boldAdjustment : undefined;
    let units = 0;
    glyphs.forEach((glyph, i) => {
      units += (glyph.advanceWidth ?? 0) + (adjust?.(glyph) ?? 0);
      if (i > 0) units += this.font.getKerningValue(glyphs[i - 1]!, glyph);
    });
    return (units * sizePt) / this.font.unitsPerEm + charSpacingPt * [...text].length;
  }
}

/**
 * Whether one line fits the box. start is where the line begins in the text
 * (in UTF-16 code units), so a measure can tell which of its characters are bold.
 */
export type Fits = (line: string, start: number) => boolean;

/** The lines of one paragraph segment (no hard break inside) that begins at offset in its text, in a box: greedy, breaking only at spaces. */
function segmentLines(segment: string, offset: number, fits: Fits): string[] {
  const lines: string[] = [];
  let line = "";
  let lineStart = offset;
  let wordStart = offset;
  for (const word of segment.split(BREAKABLE_SPACE)) {
    const candidate = line === "" ? word : line + BREAKABLE_SPACE + word;
    if (line === "" || fits(candidate, lineStart)) {
      if (line === "") lineStart = wordStart;
      line = candidate;
    } else {
      lines.push(line);
      line = word;
      lineStart = wordStart;
    }
    // A word wider than the box breaks between characters.
    while (!fits(line, lineStart) && [...line].length > 1) {
      const chars = [...line];
      let n = 1;
      while (n < chars.length && fits(chars.slice(0, n + 1).join(""), lineStart)) n++;
      const head = chars.slice(0, n).join("");
      lines.push(head);
      lineStart += head.length;
      line = line.slice(head.length);
    }
    wordStart += word.length + BREAKABLE_SPACE.length;
  }
  return [...lines, line];
}

/**
 * The lines of a text in a box, as the prediction breaks them: greedy, at
 * spaces only (a no-break space holds its words together), a word wider than
 * the box broken between characters, and a hard break ("\n") ending a line.
 * fits says whether one line fits the box. The tile writer (#79) counts a
 * tile's label and caption lines with it, so they agree with the prediction.
 */
export function wrappedLineCount(text: string, fits: Fits): number {
  return wrappedLines(text, fits).length;
}

/** The lines of a text in a box, broken as wrappedLineCount counts them (#118: a bar chart's category names). */
export function wrappedLines(text: string, fits: Fits): string[] {
  let offset = 0;
  return text.split("\n").flatMap((segment) => {
    const lines = segmentLines(segment, offset, fits);
    offset += segment.length + 1;
    return lines;
  });
}

/** A style font file: its path, for errors, and the bytes the style read (src/font-file.ts). */
export type FontSource = { readonly path: string; readonly data: Uint8Array };

/**
 * D127: each font file is parsed once per build. The style reads each file
 * once and every step passes on the same bytes, so the parsed font is kept
 * by those bytes.
 */
const parsed = new WeakMap<Uint8Array, FontShaper>();

/** The tables opentype.js needs to measure text (opentype.js 2.0.0 parse). */
const MEASURE_TABLES = ["cmap", "head", "hhea", "hmtx", "maxp"] as const;

/**
 * The font file as the prediction reads it, parsed on first use. Throws a
 * FolioError that names the file and gives folio's reason when opentype.js
 * cannot read it; the library's own message is not shown (D127).
 */
function shaperOf(file: FontSource): FontShaper {
  const known = parsed.get(file.data);
  if (known !== undefined) return known;
  let shaper: FontShaper;
  try {
    shaper = new FontShaper(parse(file.data.buffer.slice(file.data.byteOffset, file.data.byteOffset + file.data.byteLength) as ArrayBuffer));
  } catch {
    const tags = tableTags(file.data);
    const missing = MEASURE_TABLES.filter((tag) => !tags.includes(tag));
    const reason = missing.length > 0 ? `it has no ${missing.map((tag) => `"${tag}"`).join(", ")} table` : "its tables are damaged";
    throw new FolioError(`font file ${file.path} cannot be read to measure text: ${reason} (D31)`);
  }
  parsed.set(file.data, shaper);
  return shaper;
}

/** Fails with folio's reason when the font file cannot be read to measure text (src/deck-pptx.ts checks each embedded font before writing). */
export function checkMeasurable(file: FontSource): void {
  shaperOf(file);
}

/** True when the font file has a glyph for the character (one code point). */
export const holdsCharacter = (file: FontSource, character: string): boolean => shaperOf(file).holds(character);

/** A measure of one line of text in a font file, in points, as the prediction measures it (#45: the native chart's label room), with the letter spacing after every character (#118: the HTML bar chart's names). */
export function textWidthMeasure(file: FontSource): (text: string, sizePt: number, spacingPt?: number) => number {
  const shaper = shaperOf(file);
  return (text, sizePt, spacingPt = 0) => shaper.widthPt(text, sizePt, spacingPt);
}

/** The width of one line, in points: each stretch of one weight measured in its face (D123). */
function lineWidthPt(shaper: FontShaper, line: string, bold: readonly boolean[], box: TextBox): number {
  let width = 0;
  let from = 0;
  for (let i = 1; i <= line.length; i++) {
    if (i !== line.length && bold[i] === bold[from]) continue;
    width += shaper.widthPt(line.slice(from, i), box.sizePt, box.charSpacingPt, bold[from]);
    from = i;
  }
  return width;
}

/** The line count each text box gets in PowerPoint, predicted from its font file. */
export async function predictLines(boxes: readonly TextBox[]): Promise<TextBoxLines[]> {
  return boxes.map((box) => {
    const shaper = shaperOf(box.font);
    const lines = box.paragraphs.reduce((sum, runs) => {
      const text = runs.map((run) => run.text).join("");
      // The bold flag of each UTF-16 code unit of the paragraph.
      const bold = runs.flatMap((run) => Array<boolean>(run.text.length).fill(run.bold));
      const fits: Fits = (line, start) => lineWidthPt(shaper, line, bold.slice(start, start + line.length), box) <= box.widthPt;
      return sum + wrappedLineCount(text, fits);
    }, 0);
    return { slide: box.slide, region: box.region, lines };
  });
}
