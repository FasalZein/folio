import { buildFitParagraphs, FontMetricsRegistry, makeRegistryResolver, measureLayout, parseFontMetrics } from "pptx-ts/measure";
import { FolioError } from "./errors";

// D42, T4: text fit from font metrics. The line count PowerPoint gives a text
// box is predicted from the advance widths of the real font file, with the
// wrap model of pptx-ts/measure, never from Chrome (D11). The text fit build
// check (src/build-checks.ts) compares it with the line count in the Chrome
// render. The spike measured both in PowerPoint (spike/pptx/NOTE.md findings
// 16 and 34): the raw advances gave PowerPoint's count in 27 of 27 boxes, and
// the 3 percent wider advances that pptx-ts calibrated gave one box a line too
// many. So the prediction uses the raw advances.
const RAW_ADVANCES = 1;
const FULL_SCALE_PCT = 100;
const NO_SPACING_REDUCTION_PCT = 0;

/** One text box of a slide, as the PowerPoint file holds it. */
export type TextBox = {
  slide: number;
  region: string;
  paragraphs: readonly string[];
  family: string;
  /** The font file of the family, upright, at the weight of the box. */
  fontFile: Uint8Array;
  sizePt: number;
  lineSpacingPt: number;
  /** Letter spacing after every character, in points: the role's tracking. */
  charSpacingPt: number;
  /** The width of the box, which has zero insets (D42). */
  widthPt: number;
};

/** The predicted line count of one text box. */
export type TextBoxLines = { slide: number; region: string; lines: number };

/** The line count each text box gets in PowerPoint, predicted from its font file. */
export async function predictLines(boxes: readonly TextBox[]): Promise<TextBoxLines[]> {
  const registry = new FontMetricsRegistry();
  for (const box of boxes) {
    if (registry.get(box.family) === undefined) registry.set(box.family, await parseFontMetrics(box.fontFile));
  }
  const approximated = new Set<string>();
  const resolve = makeRegistryResolver(registry, (face) => approximated.add(face));
  return boxes.map((box) => {
    const runs = box.paragraphs.map((text, i) => ({ text, options: { breakLine: i < box.paragraphs.length - 1 } }));
    const paragraphs = buildFitParagraphs(runs, { fontFace: box.family, fontSize: box.sizePt, lineSpacing: box.lineSpacingPt, charSpacing: box.charSpacingPt });
    const layout = paragraphs === null ? null : measureLayout(paragraphs, box.widthPt, resolve, FULL_SCALE_PCT, NO_SPACING_REDUCTION_PCT, RAW_ADVANCES);
    if (layout === null || approximated.size > 0) throw new FolioError(`slide ${box.slide}: region "${box.region}": its line count cannot be measured with the font file of "${box.family}"`);
    return { slide: box.slide, region: box.region, lines: layout.lineCount };
  });
}
