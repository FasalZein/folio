import type { Deck, FilledRegion, Slide } from "./deck";
import type { DeckTheme, DeckWriter, EmbeddedFont, LayoutSpec, SlideShapes, TextPlaceholder } from "./deck-writer";
import { embeddingForbidden } from "./font-file";
import { createPptxTsWriter } from "./pptx-ts-writer";
import { checkMeasurable, predictLines, type TextBox, type TextBoxLines } from "./text-fit";
import { toEot } from "./eot";
import { regionsOf, STAGE, type RegionName, type SlideLayoutName } from "./slide-layouts";
import { bodySizePt, holdsWeight, lengthPt, type Style } from "./style";
import { paragraphRuns } from "./deck-pptx-text";
import { BOLD_FROM_WEIGHT, GRID_PER_INCH, inches, POINTS_PER_INCH, PowerPointError, ROLE_COLOUR, SLIDE_WIDTH_IN, themeFontOf, themeFromStyle, trackingPt, type Measure, type Notice, type SlideContent, type TextBoxSpec } from "./deck-pptx-type";
import { chartLayout, chartSlide, chartTextMeasure } from "./deck-pptx-chart";
import { tileGridSlide } from "./deck-pptx-tiles";
import { regionSlide } from "./deck-pptx-diagrams";
import { logoDataUrl, slideCoverLogoBox } from "./logos";

export { PowerPointError, themeFromStyle } from "./deck-pptx-type";

// The PowerPoint renderer of a deck (D11, D41). It reads the same checked
// deck, the same style values and the same slide grid (src/slide-layouts.ts)
// as the HTML renderer, never a position from Chrome. The theme and one
// layout per slide layout in use, with real placeholders, come from the
// style; slides fill the placeholders. It writes through the writer
// interface (D43).
//
// #79: the writer is split by slide kind: src/deck-pptx-chart.ts (the chart
// slide), src/deck-pptx-tiles.ts (the tile grid slide) and
// src/deck-pptx-diagrams.ts (every other layout, with the timeline and the
// decision tree), over src/deck-pptx-text.ts (runs, plain text and its
// notice) and src/deck-pptx-type.ts (geometry, theme colour slots, type
// roles, line width and wrap, shared shapes); src/deck-pptx-label.ts writes
// the title's label. This module defines the layouts and writes the deck.
//
// A region's paragraphs become placeholder paragraphs, with bold, italic and
// links as formatted runs. The bar chart of a chart slide is a native chart
// (#45). On a tile grid slide (#43) each card and each big number tile is a
// native shape that holds its own text, placed by the grid rules of
// src/tile-grid-boxes.ts, and the title's label is a native text shape. A
// timeline or a decision tree is one group of native shapes written from its
// diagram data (#44, D66), placed by src/diagram-boxes.ts.
// Not written natively yet: every other block
// (a list, a heading, a callout, a stat row, a code block, a table, a quote)
// is written as plain text in its placeholder, and the build names each one in
// a notice. D42: the theme font files are embedded, and the line count of each
// paragraph-only region is predicted from its font file (src/text-fit.ts).

/** The region that is the slide title of each layout: PowerPoint's title placeholder. */
const TITLE_REGION = { cover: "title", statement: "statement", "tile-grid": "title", chart: "chart", timeline: "title", "data-table": "title" } as const satisfies { [L in SlideLayoutName]: RegionName<L> };


/** The weight every slide region is drawn in: no region type role of a shipped style is bold. */
const REGULAR_WEIGHT = 400;


/**
 * D42, D31: the font files of the two theme fonts, one per face slot: the
 * upright and the italic file that hold the regular weight (or the first file
 * of the slot). A font whose embedding flag forbids embedding fails the build.
 */
function embeddedFonts(style: Style, theme: DeckTheme): EmbeddedFont[] {
  const bySlot = new Map<string, Style["fonts"][number]>();
  for (const file of style.fonts) {
    if (file.family !== theme.headingFont && file.family !== theme.bodyFont) continue;
    const key = `${file.family}\u0000${file.style}`;
    const chosen = bySlot.get(key);
    if (chosen === undefined || replacesInSlot(chosen, file)) bySlot.set(key, file);
  }
  return [...bySlot.values()].map(embeddedFont);
}

/** A file that holds the regular weight replaces a chosen one that does not. */
const replacesInSlot = (chosen: Style["fonts"][number], file: Style["fonts"][number]) => !holdsWeight(chosen.weight, REGULAR_WEIGHT) && holdsWeight(file.weight, REGULAR_WEIGHT);

/** One chosen font file, read and checked. */
function embeddedFont(file: Style["fonts"][number]): EmbeddedFont {
  const forbidden = embeddingForbidden(file.fsType);
  if (forbidden !== undefined) {
    throw new PowerPointError(`font file ${file.path} may not be embedded in the PowerPoint file: its embedding flag (OS/2 fsType 0x${file.fsType.toString(16).padStart(4, "0")}) says ${forbidden} (D31)`);
  }
  checkReadable(file);
  return { family: file.family, slot: file.style === "italic" ? "italic" : "regular", path: file.path, data: file.data };
}

/**
 * #80: the style check reads only the tables it needs; the EOT wrap and the
 * text measure (the line count prediction, the chart label room) read more.
 * A font file either cannot read fails here, named, before the writer uses it.
 * Both reasons are folio's own (D127): the EOT wrap's errors are written in
 * src/eot.ts, and the text measure gives its own reason (src/text-fit.ts).
 */
function checkReadable(file: Style["fonts"][number]): void {
  try {
    toEot(file.data);
  } catch (error) {
    throw new PowerPointError(`font file ${file.path} cannot be embedded in the PowerPoint file: the EOT wrap cannot read it: ${(error as Error).message}`);
  }
  checkMeasurable(file);
}



function layoutSpec(layout: SlideLayoutName, style: Style, theme: DeckTheme): LayoutSpec {
  const remPt = bodySizePt(style);
  // Body placeholders count up from idx 1; the title is idx 0.
  let nextBodyIdx = 1;
  // The HTML renderer draws all region text in the ink role.
  const boxes: [string, TextBoxSpec][] = layout === "chart" ? chartLayout(style).boxes : regionsOf(layout).map(([name, region]): [string, TextBoxSpec] => [name, { ...region, colour: ROLE_COLOUR.ink }]);
  const placeholders = boxes.map(([name, region]): TextPlaceholder => {
    const isTitle = name === TITLE_REGION[layout];
    const role = style.roles[region.role];
    // D73: on a slide every type role is its print value times the slide type scale.
    const sizePt = lengthPt(role.size, remPt) * style.roles["slide-type-scale"];
    return {
      name,
      kind: isTitle ? "title" : "body",
      idx: isTitle ? 0 : nextBodyIdx++,
      box: inches(region.box),
      font: themeFontOf(region.role, style, theme),
      sizePt,
      lineSpacingPt: sizePt * role["line-height"],
      charSpacingPt: trackingPt(role.tracking, sizePt, remPt, style.roles["slide-type-scale"]),
      bold: role.weight >= BOLD_FROM_WEIGHT,
      colour: region.colour,
      card: region.card,
    };
  });
  return { name: layout, background: ROLE_COLOUR.paper, placeholders };
}


function slideContent(slide: Slide, style: Style, theme: DeckTheme, measure: Measure, notice: Notice): SlideContent {
  if (slide.layout === "chart") return chartSlide(slide, style, theme, chartLayout(style).chart, measure, notice);
  if (slide.layout === "tile-grid") return tileGridSlide(slide, style, theme, measure, notice);
  return regionSlide(slide, style, theme, measure, notice);
}

/**
 * D42: the text boxes whose line count the text fit check compares: every
 * filled region whose blocks are all paragraphs. A block written as plain
 * text (with a notice) has another size and box in the HTML, so its region is
 * not compared until it is written natively.
 */
function textBoxes(deck: Deck, layouts: ReadonlyMap<string, { placeholders: readonly (TextPlaceholder & { family: string })[] }>, fonts: readonly EmbeddedFont[]): TextBox[] {
  const fontFile = (family: string) => fonts.find((font) => font.family === family && font.slot === "regular");
  return deck.slides.flatMap((slide) =>
    (slide.regions as FilledRegion<SlideLayoutName>[]).flatMap((region) => {
      if (!region.body.every((block) => block.type === "paragraph")) return [];
      const placeholder = layouts.get(slide.layout)?.placeholders.find((p) => p.name === region.name);
      if (placeholder === undefined) return [];
      // A hard break is a line break in the prediction too ("\n" ends a line in src/text-fit.ts).
      // D123: a run is bold in PowerPoint when it is markdown bold or its placeholder is bold.
      const paragraphs = region.body.map((block) => paragraphRuns(block).map((run) => ({ text: (run.lineBreakBefore ? "\n" : "") + run.text, bold: run.bold || placeholder.bold }))).filter((p) => p.length > 0);
      if (paragraphs.length === 0) return [];
      const family = placeholder.family;
      const font = fontFile(family);
      if (font === undefined) return [];
      const { sizePt, lineSpacingPt, charSpacingPt } = placeholder;
      return [{ slide: slide.number, region: region.name, paragraphs, family, font, sizePt, lineSpacingPt, charSpacingPt, widthPt: placeholder.box.w * POINTS_PER_INCH }];
    }),
  );
}

/** #110, D119: a kit's dark logo on the slide cover, a native picture with the kit name as its alternative text (D58); without a kit, the shapes as they are. */
function withCoverLogo(shapes: SlideShapes | undefined, style: Style): SlideShapes | undefined {
  const kit = style.kit;
  if (kit === undefined) return shapes;
  const dark = kit.logos.dark;
  const logo = { name: "logo", box: inches(slideCoverLogoBox(dark)), src: logoDataUrl(dark), description: kit.name, radius: 0 };
  return { before: [], after: [], ...shapes, pictures: [...(shapes?.pictures ?? []), logo] };
}

/**
 * The PowerPoint file of a deck, one notice per block it holds only as plain
 * text, and the line count of each compared text box predicted from its font
 * file (D42).
 */
export type PowerPointDeck = { bytes: Uint8Array; notices: string[]; lineCounts: TextBoxLines[] };

/** Renders a checked deck as a PowerPoint file. `file` is the source path for notices. */
export async function renderDeckPptx(deck: Deck, style: Style, file: string, writer: DeckWriter = createPptxTsWriter()): Promise<PowerPointDeck> {
  const theme = themeFromStyle(style);
  writer.setSlideSize(SLIDE_WIDTH_IN, STAGE.height / GRID_PER_INCH);
  writer.setTheme(theme);
  const fonts = embeddedFonts(style, theme);
  for (const font of fonts) writer.embedFont(font);
  const measure = chartTextMeasure(fonts, theme);
  const layouts = new Map<string, LayoutSpec & { placeholders: readonly (TextPlaceholder & { family: string })[] }>();
  for (const layout of new Set(deck.slides.map((slide) => slide.layout))) {
    const spec = layoutSpec(layout, style, theme);
    writer.defineLayout(spec);
    layouts.set(layout, { ...spec, placeholders: spec.placeholders.map((p) => ({ ...p, family: p.font === "heading" ? theme.headingFont : theme.bodyFont })) });
  }
  const notices: string[] = [];
  for (const slide of deck.slides) {
    const { text, charts, shapes } = slideContent(slide, style, theme, measure, (line, reason) => notices.push(`${file}:${line}: slide ${slide.number}: ${reason}`));
    writer.addSlide(slide.layout, text, charts, slide.layout === "cover" ? withCoverLogo(shapes, style) : shapes, slide.notes);
  }
  return { bytes: await writer.toBytes(), notices, lineCounts: await predictLines(textBoxes(deck, layouts, fonts)) };
}
