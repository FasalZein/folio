import type { Nodes } from "mdast";
import type { Deck, FilledRegion, Slide } from "./deck";
import { readFileSync } from "node:fs";
import { FIXED_COLOUR_ROLES, type DeckTheme, type DeckWriter, type EmbeddedFont, type LayoutSpec, type SlideParagraph, type TextPlaceholder, type TextRun, type ThemeFont } from "./deck-writer";
import { FolioError } from "./errors";
import { embeddingForbidden } from "./font-file";
import { COMPONENTS } from "./components";
import { createPptxTsWriter } from "./pptx-ts-writer";
import { predictLines, type TextBox, type TextBoxLines } from "./text-fit";
import { regionsOf, STAGE, type GridBox, type Region, type RegionName, type SlideLayoutName, type TypeRoleName } from "./slide-layouts";
import { bodySizePt, lengthPt, type ComponentVariants, type Style } from "./style";

// The PowerPoint renderer of a deck (D11, D41). It reads the same checked
// deck, the same style values and the same slide grid (src/slide-layouts.ts)
// as the HTML renderer, never a position from Chrome. The theme and one
// layout per slide layout in use, with real placeholders, come from the
// style; slides fill the placeholders. It writes through the writer
// interface (D43).
//
// Not written natively yet: a region's paragraphs become placeholder
// paragraphs, with bold, italic and links as formatted runs; every other block
// (a list, a heading, a callout, a stat row, a code block, a table, a quote)
// is written as plain text in its placeholder, and the build names each one in
// a notice. D42: the theme font files are embedded, and the line count of each
// paragraph-only region is predicted from its font file (src/text-fit.ts).

/** A style value the PowerPoint file cannot hold. */
export class PowerPointError extends FolioError {}

/** PowerPoint's 16:9 slide: 13.333 by 7.5 inches. */
const SLIDE_WIDTH_IN = 40 / 3;
/** Grid units per inch: the 1920-unit stage spans the slide width, so 144. */
const GRID_PER_INCH = STAGE.width / SLIDE_WIDTH_IN;

/** The region that is the slide title of each layout: PowerPoint's title placeholder. */
const TITLE_REGION = { cover: "title", statement: "statement", "tile-grid": "title", chart: "chart", timeline: "title" } as const satisfies { [L in SlideLayoutName]: RegionName<L> };

/** Type roles drawn in the theme heading font; every other type role uses the body font. */
const HEADING_ROLES: ReadonlySet<TypeRoleName> = new Set(["display", "title", "heading"]);


/**
 * D41, D76: all twelve colour slots and both fonts from the style's roles.
 * The slots carry the surface and text roles; status and evidence values go
 * with the theme as fixed colours, not as slots.
 */
export function themeFromStyle(style: Style): DeckTheme {
  const r = style.roles;
  return {
    colours: {
      dk1: r.ink,
      lt1: r.paper,
      dk2: r.panel,
      lt2: r.card,
      accent1: r.accent,
      accent2: r.tile,
      accent3: r.muted,
      accent4: r.line,
      accent5: r["panel-muted"],
      accent6: r["panel-ink"],
      hlink: r.accent,
      folHlink: r.muted,
    },
    fixedColours: Object.fromEntries(FIXED_COLOUR_ROLES.map((role) => [role, r[role]])) as DeckTheme["fixedColours"],
    headingFont: r.title.family,
    bodyFont: r.body.family,
  };
}

/** The weight every slide region is drawn in: no region type role of a shipped style is bold. */
const REGULAR_WEIGHT = 400;

/** True when a style weight ("400", or a variable font's range "100 900") holds the weight. */
function holdsWeight(weight: string, wanted: number): boolean {
  const [low = NaN, high = low] = weight.split(/\s+/).map(Number);
  return low <= wanted && wanted <= high;
}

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
    if (chosen === undefined || (!holdsWeight(chosen.weight, REGULAR_WEIGHT) && holdsWeight(file.weight, REGULAR_WEIGHT))) bySlot.set(key, file);
  }
  return [...bySlot.values()].map((file) => {
    const forbidden = embeddingForbidden(file.fsType);
    if (forbidden !== undefined) {
      throw new PowerPointError(`font file ${file.path} may not be embedded in the PowerPoint file: its embedding flag (OS/2 fsType 0x${file.fsType.toString(16).padStart(4, "0")}) says ${forbidden} (D31)`);
    }
    return { family: file.family, slot: file.style === "italic" ? "italic" : "regular", data: new Uint8Array(readFileSync(file.path)) };
  });
}

/** The theme font of a type role. A layout names a font only by reference, so the role's family must be that theme font. */
function themeFontOf(role: TypeRoleName, style: Style, theme: DeckTheme): ThemeFont {
  const font: ThemeFont = HEADING_ROLES.has(role) ? "heading" : "body";
  const family = font === "heading" ? theme.headingFont : theme.bodyFont;
  const roleFamily = style.roles[role].family;
  if (roleFamily !== family) {
    throw new PowerPointError(`style ${style.name}: role ${role} uses the font "${roleFamily}", but the PowerPoint ${font} font is "${family}" (from role ${font === "heading" ? "title" : "body"}); a slide can use only those two`);
  }
  return font;
}

const inches = (box: GridBox) => ({ x: box.x / GRID_PER_INCH, y: box.y / GRID_PER_INCH, w: box.width / GRID_PER_INCH, h: box.height / GRID_PER_INCH });

/**
 * A role's tracking (CSS letter-spacing) on a slide, in points. As in the
 * HTML (src/deck-render.ts): em follows the scaled font size; any other length
 * is its print value times the slide type scale.
 */
function trackingPt(tracking: string, sizePt: number, remPt: number, scale: number): number {
  if (tracking.endsWith("em") && !tracking.endsWith("rem")) return Number(tracking.slice(0, -2)) * sizePt;
  return lengthPt(tracking, remPt) * scale;
}

/**
 * D81: the PowerPoint text boxes of the chart layout, in reading order. Its
 * one region holds a label and a bar chart; until the native chart (#45) the
 * takeaway is the slide title and the chart's other text is plain text beside
 * it, so the outline shows the takeaway as the title. Boxes as in the HTML:
 * the label and the title in the left column, the rest in the card's place.
 */
const CHART_TEXT_BOXES: [string, Region][] = [
  ["label", { role: "label", box: { x: 84, y: 66, width: 645, height: 40 }, required: false }],
  ["chart", { role: "title", box: { x: 84, y: 120, width: 645, height: 420 }, required: true }],
  ["chart-text", { role: "body", box: { x: 795, y: 66, width: 1041, height: 954 }, required: true }],
];

function layoutSpec(layout: SlideLayoutName, style: Style, theme: DeckTheme): LayoutSpec {
  const remPt = bodySizePt(style);
  // Body placeholders count up from idx 1; the title is idx 0.
  let nextBodyIdx = 1;
  const boxes: [string, Region][] = layout === "chart" ? CHART_TEXT_BOXES : regionsOf(layout);
  const placeholders = boxes.map(([name, region]: [string, Region]): TextPlaceholder => {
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
      // The HTML renderer draws all region text in the ink role.
      colour: "tx1",
    };
  });
  return { name: layout, background: "bg1", placeholders };
}

/** A soft line break (a paragraph written over two source lines) is a space, as in the HTML. */
const softBreaks = (text: string) => text.replace(/[ \t]*\r?\n[ \t]*/g, " ");

/** The plain text of inline content. */
function inlineText(node: Nodes): string {
  if (node.type === "text" || node.type === "inlineCode") return softBreaks(node.value);
  if (node.type === "break") return " ";
  // An inline component (a mark, #29) holds its words in its body; until #43 styles it, they are plain words.
  if (node.type === "folioComponent") return node.content.body.map(inlineText).join("");
  return "children" in node ? node.children.map(inlineText).join("") : "";
}

type RunFormat = Omit<TextRun, "text">;
const PLAIN: RunFormat = { bold: false, italic: false, link: undefined, lineBreakBefore: false };

/**
 * The target a link keeps in the PowerPoint file. A link to an anchor in the
 * document (#name) has no target there: it is written as its text.
 */
const linkTarget = (url: string) => (url.startsWith("#") ? undefined : url);

/** The runs of inline content: bold (strong), italic (emphasis) and links keep their formatting and target. */
function inlineRuns(node: Nodes, format: RunFormat): TextRun[] {
  if (node.type === "text" || node.type === "inlineCode") return [{ ...format, text: softBreaks(node.value) }];
  // A hard break: an empty marker run; paragraphRuns puts the break on the next run.
  if (node.type === "break") return [{ ...format, text: "", lineBreakBefore: true }];
  // An inline component (a mark, #29) holds its words in its body; until #43 styles it, they are plain words.
  if (node.type === "folioComponent") return node.content.body.flatMap((child) => inlineRuns(child, format));
  const inner: RunFormat =
    node.type === "strong" ? { ...format, bold: true } : node.type === "emphasis" ? { ...format, italic: true } : node.type === "link" ? { ...format, link: linkTarget(node.url) } : format;
  return "children" in node ? node.children.flatMap((child) => inlineRuns(child, inner)) : [];
}

/**
 * A paragraph as runs, its outer whitespace trimmed and neighbouring runs of
 * one format joined. A hard break starts a new run that carries the line
 * break, with the whitespace around the break trimmed, as in the HTML.
 */
function paragraphRuns(node: Nodes): TextRun[] {
  const runs: TextRun[] = [];
  let pendingBreak = false;
  for (const run of inlineRuns(node, PLAIN)) {
    if (run.lineBreakBefore) {
      pendingBreak = runs.length > 0;
      continue;
    }
    const last = runs.at(-1);
    if (pendingBreak && last !== undefined) {
      const text = run.text.trimStart();
      // Whitespace alone after a break waits for the next words.
      if (text === "") continue;
      runs[runs.length - 1] = { ...last, text: last.text.trimEnd() };
      runs.push({ ...run, text, lineBreakBefore: true });
      pendingBreak = false;
    } else if (last !== undefined && last.bold === run.bold && last.italic === run.italic && last.link === run.link) runs[runs.length - 1] = { ...last, text: last.text + run.text };
    else runs.push(run);
  }
  if (runs.length > 0) {
    runs[0] = { ...runs[0]!, text: runs[0]!.text.trimStart() };
    runs[runs.length - 1] = { ...runs.at(-1)!, text: runs.at(-1)!.text.trimEnd() };
  }
  return runs.filter((run) => run.text !== "");
}

/** The text of a component's checked fields: one line per item, its values joined by spaces. */
function fieldLines(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(fieldLines);
  if (typeof value === "object" && value !== null) {
    const values = Object.values(value);
    if (values.every((v) => typeof v !== "object" || v === null)) return [values.map(String).join(" ")];
    return values.flatMap(fieldLines);
  }
  return value === undefined || value === null ? [] : [String(value)];
}

type StatItem = { value: string; label: string; caption?: string | undefined };

/**
 * A stat row's text in the order its HTML variant prints it (#30,
 * src/components/stat-row.ts): tiles print label, value, caption; plain and
 * ruled print the value first. fill and lead are not printed, so they are left out.
 */
function statRowLines(items: readonly StatItem[], variant: string | undefined): string[] {
  return items.map((item) => {
    const words = variant === "tiles" ? [item.label, item.value, item.caption] : [item.value, item.label, item.caption];
    return words.filter((word) => word !== undefined).join(" ");
  });
}

/** A block as plain paragraphs. variants is the style's variant per component, for the order a component prints its fields. */
function blockParagraphs(node: Nodes, variants: ComponentVariants): string[] {
  const inner = (child: Nodes) => blockParagraphs(child, variants);
  switch (node.type) {
    case "paragraph":
    case "heading":
      return [inlineText(node)];
    case "code":
      return node.value.split("\n");
    // A component with a Markdown body (a callout) is its body; one without (a stat row) is its field values.
    case "folioComponent":
      if (node.content.body.length > 0) return node.content.body.flatMap(inner);
      if (node.name === "stat-row") return statRowLines((node.content.fields as { items: StatItem[] }).items, variants.get(node.name));
      // A diagram or chart has its own plain-text copy in its component file (the plainText hook, src/components/definition.ts).
      return COMPONENTS.get(node.name)?.plainText?.(node.content.fields) ?? fieldLines(node.content.fields);
    case "table":
      return node.children.map((row) => row.children.map(inlineText).join(" "));
    // The HTML prints an ordered list's item numbers, so the plain text keeps them.
    case "list":
      return node.children.flatMap((item, i) => {
        const paragraphs = inner(item);
        if (!node.ordered || paragraphs.length === 0) return paragraphs;
        return [`${(node.start ?? 1) + i}. ${paragraphs[0]!.trim()}`, ...paragraphs.slice(1)];
      });
    default:
      return "children" in node ? node.children.flatMap(inner) : [];
  }
}

/** What a notice calls a block that is written as plain text. */
function blockName(node: Nodes): string {
  if (node.type === "folioComponent") return node.name;
  if (node.type === "code") return "code block";
  if (node.type === "blockquote") return "quote";
  if (node.type === "thematicBreak") return "rule";
  return node.type;
}

type Notice = (line: number, reason: string) => void;

/** A region's paragraphs, as runs. Each block that is not a paragraph is written as plain text, with a notice. */
function regionParagraphs(region: FilledRegion<SlideLayoutName>, variants: ComponentVariants, notice: Notice): SlideParagraph[] {
  return region.body.flatMap((block): SlideParagraph[] => {
    if (block.type === "paragraph") {
      const runs = paragraphRuns(block);
      return runs.length === 0 ? [] : [{ runs }];
    }
    notice(block.position?.start.line ?? region.line, `region "${region.name}": the PowerPoint file holds this ${blockName(block)} as plain text`);
    return blockParagraphs(block, variants).map((p) => p.trim()).filter((p) => p !== "");
  });
}

/** D81: a chart slide's text by CHART_TEXT_BOXES: the label, the takeaway as the title, then the chart's other text in its reading order. */
function chartSlideText(slide: Slide, variants: ComponentVariants, notice: Notice): Record<string, SlideParagraph[]> {
  const label: string[] = [];
  const title: string[] = [];
  const rest: string[] = [];
  for (const region of slide.regions as FilledRegion<SlideLayoutName>[]) {
    for (const block of region.body) {
      notice(block.position?.start.line ?? region.line, `region "${region.name}": the PowerPoint file holds this ${blockName(block)} as plain text`);
      const lines = blockParagraphs(block, variants).map((p) => p.trim()).filter((p) => p !== "");
      // parseDeck allows only a label and one bar chart here; a bar chart's plain text starts with its takeaway (src/chart.ts barChartTexts).
      if (block.type === "folioComponent" && block.name === "bar-chart") {
        title.push(...lines.slice(0, 1));
        rest.push(...lines.slice(1));
      } else {
        label.push(...lines);
      }
    }
  }
  const text: Record<string, SlideParagraph[]> = {};
  CHART_TEXT_BOXES.forEach(([name], i) => {
    const lines = [label, title, rest][i]!;
    if (lines.length > 0) text[name] = lines;
  });
  return text;
}

function slideText(slide: Slide, variants: ComponentVariants, notice: Notice): Record<string, SlideParagraph[]> {
  if (slide.layout === "chart") return chartSlideText(slide, variants, notice);
  const text: Record<string, SlideParagraph[]> = {};
  for (const region of slide.regions as FilledRegion<SlideLayoutName>[]) {
    const paragraphs = regionParagraphs(region, variants, notice);
    if (paragraphs.length > 0) text[region.name] = paragraphs;
  }
  return text;
}

/** Points per inch: a placeholder box is in inches. */
const POINTS_PER_INCH = 72;

/**
 * D42: the text boxes whose line count the text fit check compares: every
 * filled region whose blocks are all paragraphs. A block written as plain
 * text (with a notice) has another size and box in the HTML, so its region is
 * not compared until it is written natively.
 */
function textBoxes(deck: Deck, layouts: ReadonlyMap<string, { placeholders: readonly (TextPlaceholder & { family: string })[] }>, fonts: readonly EmbeddedFont[]): TextBox[] {
  const fontFile = (family: string) => fonts.find((font) => font.family === family && font.slot === "regular")?.data;
  return deck.slides.flatMap((slide) =>
    (slide.regions as FilledRegion<SlideLayoutName>[]).flatMap((region) => {
      if (!region.body.every((block) => block.type === "paragraph")) return [];
      // A hard break is a line break in the prediction too ("\n" ends a line in src/text-fit.ts).
      const paragraphs = region.body.map((block) => paragraphRuns(block).map((run) => (run.lineBreakBefore ? "\n" : "") + run.text).join("")).filter((p) => p !== "");
      const placeholder = layouts.get(slide.layout)?.placeholders.find((p) => p.name === region.name);
      if (paragraphs.length === 0 || placeholder === undefined) return [];
      const family = placeholder.family;
      const data = fontFile(family);
      if (data === undefined) return [];
      const { sizePt, lineSpacingPt, charSpacingPt } = placeholder;
      return [{ slide: slide.number, region: region.name, paragraphs, family, fontFile: data, sizePt, lineSpacingPt, charSpacingPt, widthPt: placeholder.box.w * POINTS_PER_INCH }];
    }),
  );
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
  const layouts = new Map<string, LayoutSpec & { placeholders: readonly (TextPlaceholder & { family: string })[] }>();
  for (const layout of new Set(deck.slides.map((slide) => slide.layout))) {
    const spec = layoutSpec(layout, style, theme);
    writer.defineLayout(spec);
    layouts.set(layout, { ...spec, placeholders: spec.placeholders.map((p) => ({ ...p, family: p.font === "heading" ? theme.headingFont : theme.bodyFont })) });
  }
  const notices: string[] = [];
  for (const slide of deck.slides) {
    writer.addSlide(slide.layout, slideText(slide, style.variants, (line, reason) => notices.push(`${file}:${line}: slide ${slide.number}: ${reason}`)));
  }
  return { bytes: await writer.toBytes(), notices, lineCounts: await predictLines(textBoxes(deck, layouts, fonts)) };
}
