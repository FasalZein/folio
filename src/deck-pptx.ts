import type { Nodes } from "mdast";
import type { Deck, FilledRegion, Slide } from "./deck";
import { readFileSync } from "node:fs";
import { FIXED_COLOUR_ROLES, type BarChartSpec, type Box, type Card, type DeckTheme, type DeckWriter, type DiagramGroup, type EmbeddedFont, type LayoutSpec, type LineShape, type ShapeParagraph, type SlideParagraph, type SlideShapes, type TextPlaceholder, type TextRun, type TextShape, type ThemeColour, type ThemeFont } from "./deck-writer";
import type { ColourRole, GridDiagram } from "./diagram";
import { drawnPoints, FLOW_LOOK, flowTexts, lineMiddle, type FlowDiagram, type FlowPoint } from "./flow-diagram";
import { flowStage, gridDiagramBoxes } from "./diagram-boxes";
import { timelineDiagram } from "./components/timeline";
import { slideFlowDiagram } from "./components/decision-tree";
import { BENTO_TILES, blockBoxes, cardGridBoxes, statRowBoxes } from "./tile-grid-boxes";
import { LEAD_NUMBER_SCALE } from "./components/stat-row";
import { barChartData } from "./components/bar-chart";
import { barChartParts, PLACED_BAR_SHARE, PLACED_PADDING_REM, UNIT_MARGIN_REM, type BarChartParts } from "./chart";
import { withUnit } from "./chart-text";
import { FolioError } from "./errors";
import { embeddingForbidden } from "./font-file";
import { COMPONENTS } from "./components";
import { createPptxTsWriter } from "./pptx-ts-writer";
import { predictLines, textWidthMeasure, type TextBox, type TextBoxLines } from "./text-fit";
import { regionsOf, STAGE, type GridBox, type Region, type RegionName, type SlideLayoutName } from "./slide-layouts";
import type { TypeRoleName } from "./roles";
import { bodySizePt, lengthPt, type ComponentVariants, type Style } from "./style";

// The PowerPoint renderer of a deck (D11, D41). It reads the same checked
// deck, the same style values and the same slide grid (src/slide-layouts.ts)
// as the HTML renderer, never a position from Chrome. The theme and one
// layout per slide layout in use, with real placeholders, come from the
// style; slides fill the placeholders. It writes through the writer
// interface (D43).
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

/** Points per inch: a placeholder box is in inches. */
const POINTS_PER_INCH = 72;
/** Grid units per point: 2. */
const GRID_PER_PT = GRID_PER_INCH / POINTS_PER_INCH;

/** A placeholder box of a layout: its region's role and box, and the colour and card it is drawn with. */
type TextBoxSpec = Region & { readonly colour: ThemeColour; readonly card?: Card | undefined };

/**
 * D81, D74: the chart layout in PowerPoint. The HTML (src/deck-render.ts)
 * puts the takeaway and the tiles in a left column and the chart card in the
 * right one; here each is a placeholder, in reading order: the label, the
 * takeaway as the slide title (so the outline shows it), the highlight tile
 * (tile fill) and the total tile (card fill), each a label and a number, then
 * the card with the unit line. The native chart sits on the card under the
 * unit line. Sizes follow the style as the HTML's CSS does: rem is the print
 * body size, type sizes are scaled (D73).
 */
const CHART_LEFT_WIDTH = 645;
const CHART_COLUMN_GAP = 66;
/** The label and the takeaway boxes of the left column, as in the HTML. */
const CHART_LABEL_HEIGHT = 40;
const CHART_TITLE_TOP = 120;
const CHART_TITLE_HEIGHT = 420;

type ChartLayout = { boxes: [string, TextBoxSpec][]; chart: Box };

function chartLayout(style: Style): ChartLayout {
  const region = regionsOf("chart")[0]![1].box;
  const remPt = bodySizePt(style);
  const scale = style.roles["slide-type-scale"];
  const grid = (length: string) => lengthPt(length, remPt) * GRID_PER_PT;
  const rem = remPt * GRID_PER_PT;
  const lineHeight = (role: TypeRoleName) => lengthPt(style.roles[role].size, remPt) * scale * style.roles[role]["line-height"] * GRID_PER_PT;
  const left = (y: number, height: number): GridBox => ({ x: region.x, y, width: CHART_LEFT_WIDTH, height });
  const padding = grid(style.roles["space-5"]);
  const tileHeight = 2 * padding + lineHeight("label") + grid(style.roles["space-3"]) + lineHeight("number");
  const bottom = region.y + region.height;
  const totalTop = bottom - tileHeight;
  const highlightTop = totalTop - grid(style.roles["grid-gutter"]) - tileHeight;
  const radius = lengthPt(style.roles["radius-card"], remPt) / POINTS_PER_INCH;
  const inset = (top: number, side: number, bottom: number) => ({ left: side / GRID_PER_INCH, top: top / GRID_PER_INCH, right: side / GRID_PER_INCH, bottom: bottom / GRID_PER_INCH });
  const tile = (name: string, top: number, fill: ThemeColour): [string, TextBoxSpec][] => [
    [name, { role: "label", box: left(top, tileHeight), required: false, colour: "tx1", card: { fill, radius, insets: inset(padding, padding, padding) } }],
    [name + "-value", { role: "number", box: { x: region.x + padding, y: top + padding + lineHeight("label") + grid(style.roles["space-3"]), width: CHART_LEFT_WIDTH - 2 * padding, height: lineHeight("number") }, required: false, colour: "tx1" }],
  ];
  const card: GridBox = { x: region.x + CHART_LEFT_WIDTH + CHART_COLUMN_GAP, y: region.y, width: region.width - CHART_LEFT_WIDTH - CHART_COLUMN_GAP, height: region.height };
  const pad = { top: PLACED_PADDING_REM.top * rem, side: PLACED_PADDING_REM.side * rem, bottom: PLACED_PADDING_REM.bottom * rem };
  const plotTop = card.y + pad.top + lineHeight("body") + UNIT_MARGIN_REM * rem;
  return {
    boxes: [
      ["label", { role: "label", box: left(region.y, CHART_LABEL_HEIGHT), required: false, colour: "tx1" }],
      ["chart", { role: "title", box: left(CHART_TITLE_TOP, CHART_TITLE_HEIGHT), required: true, colour: "tx1" }],
      ...tile("highlight", highlightTop, "accent2"),
      ...tile("total", totalTop, "bg2"),
      ["unit", { role: "body", box: card, required: true, colour: "accent3", card: { fill: "bg2", radius, insets: inset(pad.top, pad.side, pad.bottom) } }],
    ],
    chart: inches({ x: card.x + pad.side, y: plotTop, width: card.width - 2 * pad.side, height: card.y + card.height - pad.bottom - plotTop }),
  };
}

function layoutSpec(layout: SlideLayoutName, style: Style, theme: DeckTheme): LayoutSpec {
  const remPt = bodySizePt(style);
  // Body placeholders count up from idx 1; the title is idx 0.
  let nextBodyIdx = 1;
  // The HTML renderer draws all region text in the ink role.
  const boxes: [string, TextBoxSpec][] = layout === "chart" ? chartLayout(style).boxes : regionsOf(layout).map(([name, region]): [string, TextBoxSpec] => [name, { ...region, colour: "tx1" }]);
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
      colour: region.colour,
      card: region.card,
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
  // An inline component (a mark, #29) holds its words in its body.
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
function inlineRuns(node: Nodes, format: RunFormat, markColour: ThemeColour | undefined): TextRun[] {
  if (node.type === "text" || node.type === "inlineCode") return [{ ...format, text: softBreaks(node.value) }];
  // A hard break: an empty marker run; paragraphRuns puts the break on the next run.
  if (node.type === "break") return [{ ...format, text: "", lineBreakBefore: true }];
  // An inline component (a mark, #29) holds its words in its body, in the mark's colour (#43).
  if (node.type === "folioComponent") return node.content.body.flatMap((child) => inlineRuns(child, node.name === "mark" && markColour !== undefined ? { ...format, colour: markColour } : format, markColour));
  const inner: RunFormat =
    node.type === "strong" ? { ...format, bold: true } : node.type === "emphasis" ? { ...format, italic: true } : node.type === "link" ? { ...format, link: linkTarget(node.url) } : format;
  return "children" in node ? node.children.flatMap((child) => inlineRuns(child, inner, markColour)) : [];
}

/**
 * A paragraph as runs, its outer whitespace trimmed and neighbouring runs of
 * one format joined. A hard break starts a new run that carries the line
 * break, with the whitespace around the break trimmed, as in the HTML.
 */
function paragraphRuns(node: Nodes, markColour?: ThemeColour): TextRun[] {
  const runs: TextRun[] = [];
  let pendingBreak = false;
  for (const run of inlineRuns(node, PLAIN, markColour)) {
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
    } else if (last !== undefined && last.bold === run.bold && last.italic === run.italic && last.link === run.link && last.colour === run.colour) runs[runs.length - 1] = { ...last, text: last.text + run.text };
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
/**
 * #43: the colour of a marked title part (src/components/mark.ts): the grey
 * part is muted (accent 3). The marker variant's tint highlight is not
 * written yet: its words keep the title colour.
 */
const markColourOf = (variants: ComponentVariants): ThemeColour | undefined => (variants.get("mark") === "grey-part" ? "accent3" : undefined);

function regionParagraphs(region: FilledRegion<SlideLayoutName>, variants: ComponentVariants, notice: Notice): SlideParagraph[] {
  return region.body.flatMap((block): SlideParagraph[] => {
    if (block.type === "paragraph") {
      const runs = paragraphRuns(block, markColourOf(variants));
      return runs.length === 0 ? [] : [{ runs }];
    }
    notice(block.position?.start.line ?? region.line, `region "${region.name}": the PowerPoint file holds this ${blockName(block)} as plain text`);
    return blockParagraphs(block, variants).map((p) => p.trim()).filter((p) => p !== "");
  });
}

/**
 * D20, D82, D84: the Excel number format that shows a value as the source
 * writes it, then its unit: "1,021" with "min" is #,##0" min", "2.50" with
 * "%" is 0.00"%". The unit is a quoted literal, so a "%" does not multiply.
 */
function valueFormat(written: string, unit: string | undefined): string {
  const [, whole = "", decimals = ""] = /^-?([\d,]+)(?:\.(\d+))?$/.exec(written) ?? [];
  // A value written with leading zeros ("07", "0,000", D82) keeps them: each digit is a zero placeholder.
  const digits = whole.length > 1 && whole.startsWith("0") ? whole.replace(/\d/g, "0") : whole.includes(",") ? "#,##0" : "0";
  const number = decimals === "" ? digits : `${digits}.${"0".repeat(decimals.length)}`;
  const suffix = withUnit("", unit);
  // A quote in a quoted literal ends it, is escaped, and opens it again.
  return suffix === "" ? number : `${number}"${suffix.replaceAll('"', '"\\""')}"`;
}

/** D74, Gulf "Chart rules": the native chart of a single-series bar chart: the highlight bar in panel, the others in tile, values in ink outside the bar ends, the axis line in muted. */
/** A rough width per character, in text sizes, for a style with no upright body font file. */
const FALLBACK_CHARACTER_WIDTH = 0.6;

/** The chart text measure: the upright body font file, parsed on first use (only a chart slide needs it). */
function chartTextMeasure(fonts: readonly EmbeddedFont[], theme: DeckTheme): Measure {
  let measure: Measure | undefined;
  return (text, sizePt) => {
    if (measure === undefined) {
      const file = fonts.find((font) => font.family === theme.bodyFont && font.slot === "regular");
      measure = file === undefined ? (t, size) => [...t].length * FALLBACK_CHARACTER_WIDTH * size : textWidthMeasure(file.data);
    }
    return measure(text, sizePt);
  };
}

/** Bold value labels are measured with the regular font file; this allows for the wider bold letters. */
const BOLD_ALLOWANCE = 1.1;
/** Room between a bar end and its label, and between the names and the axis, in body sizes. */
const LABEL_GAP_EM = 0.75;
/** The category names never take more than this share of the chart box. */
const MAX_NAMES_SHARE = 0.45;

/** Measures a text in the body font, in points. */
type Measure = (text: string, sizePt: number) => number;

/**
 * The plot area and the value axis maximum, as the HTML chart lays them out
 * (src/chart.ts): the names column as wide as the longest name, and the
 * largest bar ending where its label (the longest label, to be safe) still fits.
 */
function plotLayout(parts: BarChartParts, box: Box, sizePt: number, measure: Measure): Pick<BarChartSpec, "plot" | "valueMax"> {
  const series = parts.series[0]!;
  const boxPt = box.w * POINTS_PER_INCH;
  const gap = LABEL_GAP_EM * sizePt;
  const names = Math.min(MAX_NAMES_SHARE * boxPt, Math.max(...parts.categories.map((name) => measure(name, sizePt))) + gap);
  const plotPt = boxPt - names;
  const label = Math.max(...series.values.map((v) => measure(withUnit(v.written, series.unit), sizePt))) * BOLD_ALLOWANCE + gap;
  const largest = Math.max(...series.values.map((v) => v.value));
  return {
    plot: { x: names / boxPt, w: plotPt / boxPt },
    valueMax: largest > 0 ? largest / Math.max(0.1, 1 - label / plotPt) : undefined,
  };
}

function barChartSpec(parts: BarChartParts, box: Box, style: Style, theme: DeckTheme, measure: Measure): BarChartSpec {
  const series = parts.series[0]!;
  const remPt = bodySizePt(style);
  const sizePt = lengthPt(style.roles.body.size, remPt) * style.roles["slide-type-scale"];
  return {
    ...plotLayout(parts, box, sizePt, measure),
    box,
    categories: parts.categories,
    series: { name: series.name, values: series.values.map((v) => ({ value: v.value, format: valueFormat(v.written, series.unit) })) },
    highlight: parts.highlight?.index,
    // D76 slots: tx2 is dark 2 (panel), accent2 is tile, accent3 is muted.
    colours: { bar: "accent2", highlight: "tx2", text: "tx1", axis: "accent3" },
    // D73: line weight does not scale on a slide.
    axisLinePt: lengthPt(style.roles["line-weight"], remPt),
    font: themeFontOf("body", style, theme),
    sizePt,
    // The values are weight 650 in the HTML; a chart label is bold or not.
    boldValues: true,
    // A whole percentage, as the chart part takes it.
    gapWidthPct: Math.round(((1 - PLACED_BAR_SHARE) / PLACED_BAR_SHARE) * 100),
  };
}

type SlideContent = { text: Record<string, SlideParagraph[]>; charts: BarChartSpec[]; shapes?: SlideShapes };

/**
 * D81: a chart slide by the chart layout's placeholders: the label, the
 * takeaway as the title, the highlight and total tiles, the unit line, and
 * the bar chart as a native chart. A chart with several series is not native
 * yet (each series would need its name on its first bar): it is plain text,
 * with a notice.
 */
function chartSlide(slide: Slide, style: Style, theme: DeckTheme, chartBox: Box, measure: Measure, notice: Notice): SlideContent {
  const text: Record<string, SlideParagraph[]> = {};
  const charts: BarChartSpec[] = [];
  const add = (name: string, ...paragraphs: SlideParagraph[]) => (text[name] ??= []).push(...paragraphs);
  for (const region of slide.regions as FilledRegion<SlideLayoutName>[]) {
    for (const block of region.body) {
      // parseDeck allows only a label and one bar chart here.
      if (block.type === "paragraph") {
        const runs = paragraphRuns(block);
        if (runs.length > 0) add("label", { runs });
        continue;
      }
      const parts = block.type === "folioComponent" && block.name === "bar-chart" ? barChartParts(barChartData(block.content.fields as Parameters<typeof barChartData>[0])) : undefined;
      if (parts !== undefined && parts.series.length === 1) {
        add("chart", parts.takeaway);
        if (parts.highlight !== undefined) {
          add("highlight", parts.highlight.label);
          add("highlight-value", parts.highlight.value);
        }
        if (parts.total !== undefined) {
          add("total", parts.total.label);
          add("total-value", parts.total.value);
        }
        if (parts.unit !== undefined) add("unit", parts.unit);
        charts.push(barChartSpec(parts, chartBox, style, theme, measure));
        continue;
      }
      notice(block.position?.start.line ?? region.line, `region "${region.name}": the PowerPoint file holds this ${blockName(block)} as plain text`);
      const lines = blockParagraphs(block, style.variants).map((p) => p.trim()).filter((p) => p !== "");
      if (parts === undefined) {
        add("label", ...lines);
        continue;
      }
      // A bar chart's plain text starts with its takeaway (src/chart.ts barChartTexts).
      const [takeaway, ...rest] = lines;
      if (takeaway !== undefined) add("chart", takeaway);
      if (rest.length > 0) add("unit", ...rest);
    }
  }
  return { text, charts };
}

/** A type role's settings on a slide, in points (D73: the print size times the slide type scale), times factor; bold when its weight is. */
type RoleType = { font: ThemeFont; sizePt: number; lineSpacingPt: number; charSpacingPt: number; bold: boolean };

/** The lowest CSS weight drawn bold in a native shape: PowerPoint has regular and bold only (Gulf's label is 650). */
const BOLD_FROM_WEIGHT = 600;

function roleType(name: TypeRoleName, style: Style, theme: DeckTheme, factor = 1): RoleType {
  const role = style.roles[name];
  const scale = style.roles["slide-type-scale"];
  const remPt = bodySizePt(style);
  const sizePt = lengthPt(role.size, remPt) * scale * factor;
  return { font: themeFontOf(name, style, theme), sizePt, lineSpacingPt: sizePt * role["line-height"], charSpacingPt: trackingPt(role.tracking, sizePt, remPt, scale), bold: Number(role.weight) >= BOLD_FROM_WEIGHT };
}

const plainRuns = (text: string): TextRun[] => [{ ...PLAIN, text }];

/** The number of lines a text takes in a width, broken at spaces: what the room above a tile's number allows for. */
function wrappedLines(text: string, type: RoleType, widthPt: number, measure: Measure): number {
  let lines = 1;
  let line = "";
  for (const word of text.split(/\s+/).filter((w) => w !== "")) {
    const next = line === "" ? word : `${line} ${word}`;
    if (line !== "" && measure(next, type.sizePt) + type.charSpacingPt * [...next].length > widthPt) {
      lines++;
      line = word;
    } else line = next;
  }
  return lines;
}

/** The fill of each card and tile fill (src/components/card.ts fillRules): card, tile, and the panel (dark 2). */
const FILL_COLOUR = { card: "bg2", tile: "accent2", panel: "tx2" } as const satisfies Record<string, ThemeColour>;
type Fill = keyof typeof FILL_COLOUR;

/** What the shapes of a tile grid slide are built from. Lengths are in grid units. */
type TileContext = { style: Style; theme: DeckTheme; measure: Measure; notice: Notice; grid: (length: string) => number };

function paragraph(runs: readonly TextRun[], type: RoleType, colour: ThemeColour, spaceBeforePt: number): ShapeParagraph {
  const { bold, ...rest } = type;
  return { runs: bold ? runs.map((run) => ({ ...run, bold: true })) : runs, ...rest, colour, spaceBeforePt };
}

function cardOf(fill: Fill, padding: number, ctx: TileContext): Card {
  const inset = padding / GRID_PER_INCH;
  return { fill: FILL_COLOUR[fill], radius: lengthPt(ctx.style.roles["radius-card"], bodySizePt(ctx.style)) / POINTS_PER_INCH, insets: { left: inset, top: inset, right: inset, bottom: inset } };
}

type StatTile = StatItem & { fill?: Fill | undefined; lead?: boolean | undefined };

/**
 * A big number tile (src/components/stat-row.ts tilesCss): the label at the
 * top, the number and the caption at the foot. One shape holds all three; the
 * room above the number puts it at the foot, as the HTML's free row does.
 * footPt is the room under the number: the tile's own caption in the bento;
 * in a row of tiles the tallest caption of the row, because the HTML's tiles
 * share their rows (a subgrid), so the numbers of one row stay level.
 */
function tileShape(name: string, item: StatTile, box: GridBox, padding: number, footPt: number, ctx: TileContext): TextShape {
  const { style, theme, measure, grid } = ctx;
  const fill = item.fill ?? "card";
  const panel = fill === "panel";
  const label = roleType("label", style, theme);
  const value = roleType("number", style, theme, item.lead === true ? LEAD_NUMBER_SCALE : 1);
  const caption = roleType("body", style, theme);
  const widthPt = (box.width - 2 * padding) / GRID_PER_PT;
  const innerPt = (box.height - 2 * padding) / GRID_PER_PT;
  const captionGapPt = grid(style.roles["space-2"]) / GRID_PER_PT;
  const labelPt = wrappedLines(item.label, label, widthPt, measure) * label.lineSpacingPt;
  const labelGapPt = (grid(style.roles["space-6"]) + grid(style.roles["space-2"])) / GRID_PER_PT;
  const valueBeforePt = Math.max(labelGapPt, innerPt - labelPt - value.lineSpacingPt - footPt);
  const soft: ThemeColour = panel ? "accent5" : "tx1";
  return {
    name,
    box: inches(box),
    card: cardOf(fill, padding, ctx),
    align: "left",
    paragraphs: [
      paragraph(plainRuns(item.label), label, soft, 0),
      paragraph(plainRuns(item.value), value, panel ? "accent6" : "tx1", valueBeforePt),
      ...(item.caption === undefined ? [] : [paragraph(plainRuns(item.caption), caption, soft, captionGapPt)]),
    ],
  };
}

/** The room a tile's caption takes under its number, in points: the space-2 gap and its lines. */
function captionRoomPt(item: StatTile, box: GridBox, padding: number, ctx: TileContext): number {
  if (item.caption === undefined) return 0;
  const caption = roleType("body", ctx.style, ctx.theme);
  const widthPt = (box.width - 2 * padding) / GRID_PER_PT;
  return ctx.grid(ctx.style.roles["space-2"]) / GRID_PER_PT + wrappedLines(item.caption, caption, widthPt, ctx.measure) * caption.lineSpacingPt;
}

/** A stat in the plain or ruled variant (no fill): the value, then the label and the caption in muted. */
function plainStatShape(name: string, item: StatItem, box: GridBox, ctx: TileContext): TextShape {
  const { style, theme, grid } = ctx;
  const gapPt = grid(style.roles["space-1"]) / GRID_PER_PT;
  return {
    name,
    box: inches(box),
    card: undefined,
    align: "left",
    paragraphs: [
      paragraph(plainRuns(item.value), roleType("number", style, theme), "tx1", 0),
      paragraph(plainRuns(item.label), roleType("label", style, theme), "accent3", gapPt),
      ...(item.caption === undefined ? [] : [paragraph(plainRuns(item.caption), roleType("body", style, theme), "accent3", gapPt)]),
    ],
  };
}

/**
 * A card (src/components/card.ts): its label, its heading and its text in
 * one filled shape, top aligned, a space-2 gap between them and space-4 more
 * under the label. A block in a card that is not a paragraph or a heading is
 * plain body text, with a notice.
 */
function cardShape(name: string, node: Nodes, box: GridBox, ctx: TileContext, line: number): TextShape {
  const { style, theme, grid } = ctx;
  const fields = node.type === "folioComponent" ? node.content.fields : {};
  const body = node.type === "folioComponent" ? node.content.body : [];
  const fill = (fields.fill as Fill | undefined) ?? "card";
  const panel = fill === "panel";
  const ink: ThemeColour = panel ? "accent6" : "tx1";
  const gapPt = grid(style.roles["space-2"]) / GRID_PER_PT;
  const [first, ...rest] = body;
  const hasLabel = first?.type === "paragraph" && rest.some((child) => child.type === "heading");
  const paragraphs: ShapeParagraph[] = [];
  let before = 0;
  body.forEach((child, i) => {
    if (hasLabel && i === 0) {
      paragraphs.push(paragraph(paragraphRuns(child), roleType("label", style, theme), panel ? "accent5" : "tx1", 0));
      before = gapPt + grid(style.roles["space-4"]) / GRID_PER_PT;
      return;
    }
    // A card heading on a slide is in the body role, as the HTML draws it: the
    // deck's region rule (.region-body h3, src/deck-render.ts) comes after the
    // card's heading rule and wins.
    const type = roleType("body", style, theme);
    const lines: TextRun[][] = child.type === "paragraph" || child.type === "heading" ? [paragraphRuns(child)] : plainLines(child, style, ctx.notice, child.position?.start.line ?? line, "card").map(plainRuns);
    for (const runs of lines.filter((r) => r.length > 0)) {
      paragraphs.push(paragraph(runs, type, ink, paragraphs.length === 0 ? 0 : before));
      before = gapPt;
    }
  });
  return { name, box: inches(box), card: cardOf(fill, grid(style.roles["space-5"]), ctx), align: "left", paragraphs };
}

/** A block as plain lines, with a notice that the PowerPoint file holds it as plain text. */
function plainLines(block: Nodes, style: Style, notice: Notice, line: number, where: string): string[] {
  notice(line, `${where}: the PowerPoint file holds this ${blockName(block)} as plain text`);
  return blockParagraphs(block, style.variants).map((p) => p.trim()).filter((p) => p !== "");
}

/** The shapes of one block of the tiles region in its box: a stat row's tiles, a grid's cards, or a text shape. */
function tileBlockShapes(block: Nodes, box: GridBox, index: number, region: FilledRegion<SlideLayoutName>, ctx: TileContext): TextShape[] {
  const { style, grid } = ctx;
  const gutter = grid(style.roles["grid-gutter"]);
  const name = `block-${index + 1}`;
  const line = block.position?.start.line ?? region.line;
  if (block.type === "folioComponent" && block.name === "stat-row") {
    const items = (block.content.fields as { items: StatTile[] }).items;
    const tiles = style.variants.get("stat-row") === "tiles";
    const boxes = statRowBoxes(box, items.length, tiles, gutter);
    // The bento pads its tiles by space-6, a row of tiles by space-5 (src/deck-render.ts, src/components/stat-row.ts).
    const bento = tiles && items.length === BENTO_TILES;
    const padding = grid(style.roles[bento ? "space-6" : "space-5"]);
    const feet = items.map((item, i) => captionRoomPt(item, boxes[i]!, padding, ctx));
    const rowFoot = Math.max(0, ...feet);
    return items.map((item, i) => (tiles ? tileShape(`${name}-tile-${i + 1}`, item, boxes[i]!, padding, bento ? feet[i]! : rowFoot, ctx) : plainStatShape(`${name}-stat-${i + 1}`, item, boxes[i]!, ctx)));
  }
  if (block.type === "folioComponent" && block.name === "grid") {
    const cards = block.content.body.filter((child) => child.type === "folioComponent" && child.name === "card");
    const spans = cards.map((card) => Number((card.type === "folioComponent" ? card.content.fields.span : undefined) ?? "1"));
    const boxes = cardGridBoxes(box, Number(block.content.fields.columns), spans, gutter);
    return cards.map((card, i) => cardShape(`${name}-card-${i + 1}`, card, boxes[i]!, ctx, line));
  }
  const body = roleType("body", style, ctx.theme);
  const lines: TextRun[][] = block.type === "paragraph" ? [paragraphRuns(block)] : plainLines(block, style, ctx.notice, line, `region "${region.name}"`).map(plainRuns);
  return [{ name, box: inches(box), card: undefined, align: "left", paragraphs: lines.filter((r) => r.length > 0).map((runs) => paragraph(runs, body, "tx1", 0)) }];
}

const isComponent = (node: Nodes, name: string) => node.type === "folioComponent" && node.name === name;

/**
 * #43: a tile grid slide. The title's label is a native text shape at the
 * right of the title, in the label role, drawn before the title so that it
 * reads first, as in the PDF. A tiles region that holds a stat row or a card
 * grid is native shapes, one per tile and per card; a tiles region of
 * paragraphs only stays in its placeholder, so the text fit check compares it.
 */
function tileGridSlide(slide: Slide, style: Style, theme: DeckTheme, measure: Measure, notice: Notice): SlideContent {
  const remPt = bodySizePt(style);
  const ctx: TileContext = { style, theme, measure, notice, grid: (length) => lengthPt(length, remPt) * GRID_PER_PT };
  const text: Record<string, SlideParagraph[]> = {};
  const before: TextShape[] = [];
  const after: TextShape[] = [];
  const filledRegions: string[] = [];
  const boxes = new Map<string, Region>(regionsOf("tile-grid"));
  for (const region of slide.regions as FilledRegion<SlideLayoutName>[]) {
    const box = boxes.get(region.name)!.box;
    const labels = region.name === "title" ? region.body.filter((block) => isComponent(block, "label")) : [];
    for (const label of labels) before.push(labelShape(blockParagraphs(label, style.variants).join(" ").trim(), box, ctx));
    if (region.name === "tiles" && region.body.some((block) => isComponent(block, "stat-row") || isComponent(block, "grid"))) {
      const blockBoxList = blockBoxes(box, region.body.length, ctx.grid(style.roles["grid-gutter"]));
      region.body.forEach((block, i) => after.push(...tileBlockShapes(block, blockBoxList[i]!, i, region, ctx)));
      filledRegions.push(region.name);
      continue;
    }
    const paragraphs = regionParagraphs({ ...region, body: region.body.filter((block) => !labels.includes(block)) }, style.variants, notice);
    if (paragraphs.length > 0) text[region.name] = paragraphs;
  }
  return { text, charts: [], shapes: { before, after, filledRegions } };
}

/** Room left and right of a label's words for the bracket lines of the bracket variant, in grid units. */
const LABEL_SIDE_ROOM = "space-3";
/** Allows for the label's weight: the words are measured with the regular font file. */
const LABEL_WIDTH_ALLOWANCE = 1.15;

/** The label of a title region (D77): one line in the label role, right aligned at the top right of the region, as the HTML floats it. */
function labelShape(words: string, region: GridBox, ctx: TileContext): TextShape {
  const type = roleType("label", ctx.style, ctx.theme);
  const wordsPt = (ctx.measure(words, type.sizePt) + type.charSpacingPt * [...words].length) * LABEL_WIDTH_ALLOWANCE;
  const width = Math.min(region.width, wordsPt * GRID_PER_PT + 2 * ctx.grid(ctx.style.roles[LABEL_SIDE_ROOM]));
  const box: GridBox = { x: region.x + region.width - width, y: region.y, width, height: type.lineSpacingPt * GRID_PER_PT };
  return { name: "label", box: inches(box), card: undefined, align: "right", paragraphs: [paragraph(plainRuns(words), type, "tx1", 0)] };
}

/** #44: the theme colour of each colour role a diagram names (D76 slots, as themeFromStyle sets them). */
const DIAGRAM_COLOUR = { paper: "bg1", ink: "tx1", muted: "accent3", card: "bg2", tile: "accent2", panel: "tx2", "panel-ink": "accent6" } as const satisfies Record<ColourRole, ThemeColour>;

const toInches = (grid: number) => grid / GRID_PER_INCH;
const NO_INSETS = { left: 0, top: 0, right: 0, bottom: 0 } as const;

/** A diagram text as one paragraph in its type role, drawn at sizePt (a diagram scales its text, D66). */
function diagramParagraph(text: string, role: TypeRoleName, colour: ThemeColour, sizePt: number, ctx: TileContext): ShapeParagraph {
  const base = roleType(role, ctx.style, ctx.theme);
  return paragraph(plainRuns(text), roleType(role, ctx.style, ctx.theme, sizePt / base.sizePt), colour, 0);
}

/** The width of one line of text in a type, in points, allowing for bold letters measured with the regular font file. */
const lineWidthPt = (text: string, type: RoleType, measure: Measure) => (measure(text, type.sizePt) + type.charSpacingPt * [...text].length) * (type.bold ? BOLD_ALLOWANCE : 1);

/**
 * #44, D66: a timeline (or any grid diagram) as one group: the white card,
 * the quarter labels, then each phase's bar with its name and its notes, in
 * the reading order of the HTML (diagramTexts). The bar holds its name. A
 * name wider than its bar sits just after it, or just before it when the
 * card has no room after it (D80), in ink, as PLACE_NAMES places it in
 * Chrome: then it is a text box beside its bar, because LibreOffice does not
 * draw a shape's text outside the shape (an inset as wide as the bar hid it).
 */
function gridDiagramGroup(diagram: GridDiagram, region: GridBox, ctx: TileContext): DiagramGroup {
  const { style, theme, measure, grid } = ctx;
  const label = roleType("label", style, theme);
  const role = diagram.nodes[0]?.text.role ?? "body";
  const text = roleType(role, style, theme);
  const space = (name: "space-1" | "space-3" | "space-4" | "space-6") => grid(style.roles[name]);
  const boxes = gridDiagramBoxes(diagram, region, {
    padding: space("space-6"), rowGap: space("space-3"), pillPadding: space("space-4"), noteGap: space("space-1"),
    labelSize: label.sizePt * GRID_PER_PT, labelLine: label.lineSpacingPt * GRID_PER_PT,
    textSize: text.sizePt * GRID_PER_PT, textLineHeight: style.roles[role]["line-height"],
  });
  const textPt = boxes.textSize / GRID_PER_PT;
  const shapes: TextShape[] = [{ name: "card", box: inches(region), card: cardOf("card", 0, ctx), align: "left", paragraphs: [] }];
  diagram.labels.forEach((l, i) => shapes.push({ name: `label-${i + 1}`, box: inches(boxes.labels[i]!), card: undefined, align: "left", wrap: false, textBox: true, paragraphs: [diagramParagraph(l.text.text, l.text.role, DIAGRAM_COLOUR[l.text.colour], roleType(l.text.role, style, theme).sizePt, ctx)] }));
  const sidePad = space("space-6");
  const outsideGap = space("space-3");
  const innerEnd = boxes.inner.x + boxes.inner.width;
  diagram.nodes.forEach((node, i) => {
    const { pill, notes } = boxes.nodes[i]!;
    const name = diagramParagraph(node.text.text, node.text.role, DIAGRAM_COLOUR[node.text.colour], textPt, ctx);
    const words = lineWidthPt(node.text.text, roleType(node.text.role, style, theme, textPt / roleType(node.text.role, style, theme).sizePt), measure) * GRID_PER_PT;
    const radius = toInches(pill.height / 2);
    const fill = DIAGRAM_COLOUR[node.fill];
    const bar = { name: `bar-${i + 1}`, box: inches(pill), align: "left", valign: "middle", wrap: false } as const;
    if (words + 2 * sidePad <= pill.width) shapes.push({ ...bar, card: { fill, radius, insets: { left: toInches(sidePad), top: 0, right: toInches(sidePad), bottom: 0 } }, paragraphs: [name] });
    else {
      const ink = { ...name, colour: "tx1" as const };
      const afterFits = pill.x + pill.width + outsideGap + words <= innerEnd;
      const beforeFits = pill.x - outsideGap - words >= boxes.inner.x;
      const after = afterFits || (!beforeFits && innerEnd - (pill.x + pill.width) >= pill.x - boxes.inner.x);
      const x = after ? pill.x + pill.width + outsideGap : pill.x - outsideGap - words;
      shapes.push({ ...bar, card: { fill, radius, insets: NO_INSETS }, paragraphs: [] });
      shapes.push({ name: `bar-${i + 1}-name`, box: inches({ x, y: pill.y, width: words, height: pill.height }), card: undefined, align: after ? "left" : "right", valign: "middle", wrap: false, textBox: true, paragraphs: [ink] });
    }
    node.notes.forEach((note, j) => {
      const box = notes[j]!;
      shapes.push({ name: `bar-${i + 1}-note-${j + 1}`, box: inches({ ...box, x: box.x + sidePad, width: box.width - 2 * sidePad }), card: undefined, align: "left", textBox: true, paragraphs: [diagramParagraph(note.text, note.role, DIAGRAM_COLOUR[note.colour], roleType(note.role, style, theme).sizePt, ctx)] });
    });
  });
  return { name: "timeline-diagram", box: inches(region), lines: [], shapes };
}

/** A line label's pill around its words (FLOW_DIAGRAM_CSS .flow-label), as shares of the label size. */
const LABEL_PADDING = { block: 0.15, inline: 0.7 } as const;

/**
 * #44, D66, D90: a decision tree (a flow diagram) as one group: its lines,
 * then each node and the labels of the lines that leave it, in the reading
 * order of the HTML (flowTexts). The stage fills the region in width or in
 * height; node text scales with it, label text keeps the label role. Lines
 * start where the HTML draws them and end at the arrow tip, not glued.
 */
function flowDiagramGroup(diagram: FlowDiagram, region: GridBox, ctx: TileContext): DiagramGroup {
  const { style, theme, measure } = ctx;
  const { stage, unit, at } = flowStage(diagram, region);
  const remPt = bodySizePt(style);
  const point = (p: FlowPoint) => {
    const g = at(p);
    return { x: toInches(g.x), y: toInches(g.y) };
  };
  const lines: LineShape[] = diagram.lines.map((line, i) => ({ name: `line-${i + 1}`, points: drawnPoints(line).map(point), colour: DIAGRAM_COLOUR[FLOW_LOOK.line], widthPt: lengthPt(style.roles["line-weight"], remPt), arrow: line.arrow }));
  const nodePt = (diagram.textUnits * unit) / GRID_PER_PT;
  const label = roleType("label", style, theme);
  const radius = lengthPt(style.roles["radius-card"], remPt) / POINTS_PER_INCH;
  const shapes = flowTexts(diagram).map((text, i): TextShape => {
    if (text.kind === "node") {
      const { box, kind, lines: words, id } = text.node;
      const look = FLOW_LOOK.node[kind];
      const corner = at(box);
      return {
        name: `node-${id}`,
        box: inches({ x: corner.x, y: corner.y, width: box.width * unit, height: box.height * unit }),
        card: { fill: DIAGRAM_COLOUR[look.fill], radius, insets: NO_INSETS },
        align: diagram.layout === "columns" ? "left" : "center",
        valign: "middle",
        wrap: false,
        paragraphs: words.map((line) => diagramParagraph(line, FLOW_LOOK.nodeRole, DIAGRAM_COLOUR[look.text], nodePt, ctx)),
      };
    }
    const centre = at(lineMiddle(diagram.lines[text.label.line]!));
    const padBlock = LABEL_PADDING.block * label.sizePt * GRID_PER_PT;
    const padInline = LABEL_PADDING.inline * label.sizePt * GRID_PER_PT;
    const width = lineWidthPt(text.label.text, label, measure) * GRID_PER_PT + 2 * padInline;
    const height = label.lineSpacingPt * GRID_PER_PT + 2 * padBlock;
    const insets = { left: toInches(padInline), top: toInches(padBlock), right: toInches(padInline), bottom: toInches(padBlock) };
    return {
      name: `label-${i + 1}`,
      box: inches({ x: centre.x - width / 2, y: centre.y - height / 2, width, height }),
      card: { fill: DIAGRAM_COLOUR[FLOW_LOOK.label.fill], radius: toInches(height / 2), insets },
      align: "center",
      valign: "middle",
      wrap: false,
      textBox: true,
      paragraphs: [paragraph(plainRuns(text.label.text), label, DIAGRAM_COLOUR[FLOW_LOOK.label.text], 0)],
    };
  });
  return { name: "decision-tree-diagram", box: inches(stage), lines, shapes };
}

/** #44: the group of a diagram block, or none for any other block. */
function diagramGroupOf(block: Nodes, region: GridBox, ctx: TileContext): DiagramGroup | undefined {
  if (block.type !== "folioComponent") return undefined;
  if (block.name === "timeline") return gridDiagramGroup(timelineDiagram(block.content.fields as Parameters<typeof timelineDiagram>[0]), region, ctx);
  if (block.name === "decision-tree") return flowDiagramGroup(slideFlowDiagram(String(block.content.fields.flow)), region, ctx);
  return undefined;
}

/**
 * #44: a slide of any other layout. A timeline or a decision tree is one
 * group of native shapes in its region (D66); the title's label on the
 * timeline layout is a native text shape, as on the tile grid; every other
 * block fills its placeholder.
 */
function regionSlide(slide: Slide, style: Style, theme: DeckTheme, measure: Measure, notice: Notice): SlideContent {
  const remPt = bodySizePt(style);
  const ctx: TileContext = { style, theme, measure, notice, grid: (length) => lengthPt(length, remPt) * GRID_PER_PT };
  const text: Record<string, SlideParagraph[]> = {};
  const before: TextShape[] = [];
  const groups: DiagramGroup[] = [];
  const filledRegions: string[] = [];
  const boxes = new Map<string, Region>(regionsOf(slide.layout) as [string, Region][]);
  for (const region of slide.regions as FilledRegion<SlideLayoutName>[]) {
    const box = boxes.get(region.name)!.box;
    const labels = slide.layout === "timeline" && region.name === "title" ? region.body.filter((block) => isComponent(block, "label")) : [];
    for (const label of labels) before.push(labelShape(blockParagraphs(label, style.variants).join(" ").trim(), box, ctx));
    const native = region.body.filter((block) => {
      const group = diagramGroupOf(block, box, ctx);
      if (group !== undefined) groups.push(group);
      return group !== undefined;
    });
    const paragraphs = regionParagraphs({ ...region, body: region.body.filter((block) => !labels.includes(block) && !native.includes(block)) }, style.variants, notice);
    if (paragraphs.length > 0) text[region.name] = paragraphs;
    // A region that holds text as well keeps its placeholder, drawn before the group.
    else if (native.length > 0) filledRegions.push(region.name);
  }
  return { text, charts: [], shapes: { before, after: [], groups, filledRegions } };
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
    writer.addSlide(slide.layout, text, charts, shapes);
  }
  return { bytes: await writer.toBytes(), notices, lineCounts: await predictLines(textBoxes(deck, layouts, fonts)) };
}
