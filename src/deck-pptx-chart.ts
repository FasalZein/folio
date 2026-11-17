// D81, #45: the chart slide in PowerPoint: the chart layout's placeholders,
// beside the HTML's two columns, and the bar chart as a native chart.
import type { FilledRegion, Slide } from "./deck";
import type { BarChartSpec, Box, EmbeddedFont, DeckTheme, SlideParagraph, ThemeColour } from "./deck-writer";
import { barChart, barChartData } from "./components/bar-chart";
import { barChartParts, PLACED_BAR_SHARE, PLACED_PADDING, UNIT_MARGIN, type BarChartParts } from "./chart";
import { takeawayRole, withUnit } from "./chart-text";
import { textWidthMeasure } from "./text-fit";
import { CHART_COLUMNS, regionsOf, type GridBox, type SlideLayoutName } from "./slide-layouts";
import type { TypeRoleName } from "./roles";
import { bodySizePt, lengthPt, type Style } from "./style";
import { paragraphRuns, plainLines } from "./deck-pptx-text";
import { BOLD_ALLOWANCE, GRID_PER_INCH, GRID_PER_PT, inches, POINTS_PER_INCH, ROLE_COLOUR, themeFontOf, type Measure, type Notice, type SlideContent, type TextBoxSpec } from "./deck-pptx-type";

/**
 * D81, D74: the chart layout in PowerPoint. The HTML (src/deck-render.ts)
 * puts the takeaway and the tiles in a left column and the chart card in the
 * right one; here each is a placeholder, in reading order: the label, the
 * takeaway as the slide title (so the outline shows it; in the role of the
 * style's bar chart variant, D124), the highlight tile
 * (tile fill) and the total tile (card fill), each a label and a number, then
 * the card with the unit line. The native chart sits on the card under the
 * unit line. Sizes follow the style as the HTML's CSS does: rem is the print
 * body size, type sizes are scaled (D73).
 */
/** The label and the takeaway boxes of the left column, as in the HTML. */
const CHART_LABEL_HEIGHT = 40;
const CHART_TITLE_TOP = 120;
const CHART_TITLE_HEIGHT = 420;

type ChartLayout = { boxes: [string, TextBoxSpec][]; chart: Box };

export function chartLayout(style: Style): ChartLayout {
  const region = regionsOf("chart")[0]![1].box;
  const remPt = bodySizePt(style);
  const scale = style.roles["slide-type-scale"];
  const grid = (length: string) => lengthPt(length, remPt) * GRID_PER_PT;
  const lineHeight = (role: TypeRoleName) => lengthPt(style.roles[role].size, remPt) * scale * style.roles[role]["line-height"] * GRID_PER_PT;
  const left = (y: number, height: number): GridBox => ({ x: region.x, y, width: CHART_COLUMNS.left, height });
  const padding = grid(style.roles["space-5"]);
  const tileHeight = 2 * padding + lineHeight("label") + grid(style.roles["space-3"]) + lineHeight("number");
  const bottom = region.y + region.height;
  const totalTop = bottom - tileHeight;
  const highlightTop = totalTop - grid(style.roles["grid-gutter"]) - tileHeight;
  const radius = lengthPt(style.roles["radius-card"], remPt) / POINTS_PER_INCH;
  const inset = (top: number, side: number, bottom: number) => ({ left: side / GRID_PER_INCH, top: top / GRID_PER_INCH, right: side / GRID_PER_INCH, bottom: bottom / GRID_PER_INCH });
  const tile = (name: string, top: number, fill: ThemeColour): [string, TextBoxSpec][] => [
    [name, { role: "label", box: left(top, tileHeight), required: false, colour: ROLE_COLOUR.ink, card: { fill, radius, insets: inset(padding, padding, padding) } }],
    [name + "-value", { role: "number", box: { x: region.x + padding, y: top + padding + lineHeight("label") + grid(style.roles["space-3"]), width: CHART_COLUMNS.left - 2 * padding, height: lineHeight("number") }, required: false, colour: ROLE_COLOUR.ink }],
  ];
  const card: GridBox = { x: region.x + CHART_COLUMNS.left + CHART_COLUMNS.gap, y: region.y, width: region.width - CHART_COLUMNS.left - CHART_COLUMNS.gap, height: region.height };
  const pad = { top: grid(style.roles[PLACED_PADDING.top]), side: grid(style.roles[PLACED_PADDING.side]), bottom: grid(style.roles[PLACED_PADDING.bottom]) };
  const plotTop = card.y + pad.top + lineHeight("body") + grid(style.roles[UNIT_MARGIN]);
  return {
    boxes: [
      ["label", { role: "label", box: left(region.y, CHART_LABEL_HEIGHT), required: false, colour: ROLE_COLOUR.ink }],
      ["chart", { role: takeawayRole(style.variants.get(barChart.name)), box: left(CHART_TITLE_TOP, CHART_TITLE_HEIGHT), required: true, colour: ROLE_COLOUR.ink }],
      ...tile("highlight", highlightTop, ROLE_COLOUR.tile),
      ...tile("total", totalTop, ROLE_COLOUR.card),
      ["unit", { role: "body", box: card, required: true, colour: ROLE_COLOUR.muted, card: { fill: ROLE_COLOUR.card, radius, insets: inset(pad.top, pad.side, pad.bottom) } }],
    ],
    chart: inches({ x: card.x + pad.side, y: plotTop, width: card.width - 2 * pad.side, height: card.y + card.height - pad.bottom - plotTop }),
  };
}

/** The format of a value's whole part. A value written with leading zeros ("07", "0,000", D82) keeps them: each digit is a zero placeholder. */
function digitsFormat(whole: string): string {
  if (whole.length > 1 && whole.startsWith("0")) return whole.replace(/\d/g, "0");
  return whole.includes(",") ? "#,##0" : "0";
}

/**
 * D20, D82, D84: the Excel number format that shows a value as the source
 * writes it, then its unit: "1,021" with "min" is #,##0" min", "2.50" with
 * "%" is 0.00"%". The unit is a quoted literal, so a "%" does not multiply.
 */
function valueFormat(written: string, unit: string | undefined): string {
  const [, whole = "", decimals = ""] = /^-?([\d,]+)(?:\.(\d+))?$/.exec(written) ?? [];
  const digits = digitsFormat(whole);
  const number = decimals === "" ? digits : `${digits}.${"0".repeat(decimals.length)}`;
  const suffix = withUnit("", unit);
  // A quote in a quoted literal ends it, is escaped, and opens it again.
  return suffix === "" ? number : `${number}"${suffix.replaceAll('"', '"\\""')}"`;
}

/** D74, Gulf "Chart rules": the native chart of a single-series bar chart: the highlight bar in panel, the others in tile, values in ink outside the bar ends, the axis line in muted. */
/** A rough width per character, in text sizes, for a style with no upright body font file. */
const FALLBACK_CHARACTER_WIDTH = 0.6;

/** The chart text measure: the upright body font file, parsed on first use (only a chart slide needs it). */
export function chartTextMeasure(fonts: readonly EmbeddedFont[], theme: DeckTheme): Measure {
  let measure: Measure | undefined;
  return (text, sizePt) => {
    if (measure === undefined) {
      const file = fonts.find((font) => font.family === theme.bodyFont && font.slot === "regular");
      measure = file === undefined ? (t, size) => [...t].length * FALLBACK_CHARACTER_WIDTH * size : textWidthMeasure(file);
    }
    return measure(text, sizePt);
  };
}


/** Room between a bar end and its label, and between the names and the axis, in body sizes. */
const LABEL_GAP_EM = 0.75;
/** The category names never take more than this share of the chart box. */
const MAX_NAMES_SHARE = 0.45;



/** The plot never shrinks the bars' share of it below this, however long the labels are. */
const MIN_BARS_SHARE = 0.1;

/**
 * The plot area and the value axis range, as the HTML chart lays them out
 * (src/chart.ts): the names column as wide as the longest name, and the
 * largest bar ending where its label (the longest label of a bar that is not
 * negative, to be safe) still fits. D101: with a negative value the axis
 * minimum leaves room left of the smallest bar for the longest negative label,
 * and the category axis (the zero line) crosses the value axis at 0.
 */
function plotLayout(parts: BarChartParts, box: Box, sizePt: number, measure: Measure): Pick<BarChartSpec, "plot" | "valueMin" | "valueMax"> {
  const series = parts.series[0]!;
  const boxPt = box.w * POINTS_PER_INCH;
  const gap = LABEL_GAP_EM * sizePt;
  const names = Math.min(MAX_NAMES_SHARE * boxPt, Math.max(...parts.categories.map((name) => measure(name, sizePt))) + gap);
  const plotPt = boxPt - names;
  const labelRoom = (negative: boolean) => {
    const widths = series.values.filter((v) => (v.value < 0) === negative).map((v) => measure(withUnit(v.written, series.unit), sizePt));
    return widths.length === 0 ? 0 : Math.max(...widths) * BOLD_ALLOWANCE + gap;
  };
  const largest = Math.max(0, ...series.values.map((v) => v.value));
  const smallest = Math.min(0, ...series.values.map((v) => v.value));
  const plot = { x: names / boxPt, w: plotPt / boxPt };
  if (largest === smallest) return { plot, valueMin: undefined, valueMax: undefined };
  const left = labelRoom(true);
  const right = labelRoom(false);
  const perPt = (largest - smallest) / Math.max(MIN_BARS_SHARE * plotPt, plotPt - left - right);
  return { plot, valueMin: smallest < 0 ? smallest - left * perPt : undefined, valueMax: largest + right * perPt };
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
    colours: { bar: ROLE_COLOUR.tile, highlight: ROLE_COLOUR.panel, text: ROLE_COLOUR.ink, axis: ROLE_COLOUR.muted },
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


/**
 * D81: a chart slide by the chart layout's placeholders: the label, the
 * takeaway as the title, the highlight and total tiles, the unit line, and
 * the bar chart as a native chart. A chart with several series is not native
 * yet (each series would need its name on its first bar): it is plain text,
 * with a notice.
 */
export function chartSlide(slide: Slide, style: Style, theme: DeckTheme, chartBox: Box, measure: Measure, notice: Notice): SlideContent {
  const text: Record<string, SlideParagraph[]> = {};
  const charts: BarChartSpec[] = [];
  const add: AddText = (name, ...paragraphs) => (text[name] ??= []).push(...paragraphs);
  for (const region of slide.regions as FilledRegion<SlideLayoutName>[]) {
    for (const block of region.body) {
      const parts = nativeChartParts(block);
      if (parts === undefined) addPlainBlock(block, region, style, notice, add);
      else {
        addChartParts(parts, add);
        charts.push(barChartSpec(parts, chartBox, style, theme, measure));
      }
    }
  }
  return { text, charts };
}

/** Adds paragraphs to the placeholder of that name. */
type AddText = (name: string, ...paragraphs: SlideParagraph[]) => void;

type Block = FilledRegion<SlideLayoutName>["body"][number];

const isBarChart = (block: Block) => block.type === "folioComponent" && block.name === barChart.name;

/** The parts of a bar chart block that is written as a native chart: one with one series. */
function nativeChartParts(block: Block): BarChartParts | undefined {
  if (block.type !== "folioComponent" || block.name !== barChart.name) return undefined;
  const parts = barChartParts(barChartData(block.content.fields as Parameters<typeof barChartData>[0]));
  return parts.series.length === 1 ? parts : undefined;
}

/** The text of a native chart's placeholders: the takeaway, the tiles and the unit line. */
function addChartParts(parts: BarChartParts, add: AddText): void {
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
}

/** The label paragraph as runs; an empty one adds nothing. */
function addLabel(block: Extract<Block, { type: "paragraph" }>, add: AddText): void {
  const runs = paragraphRuns(block);
  if (runs.length > 0) add("label", { runs });
}

/** A block that is not a native chart: the label paragraph, or plain text with a notice. */
function addPlainBlock(block: Block, region: FilledRegion<SlideLayoutName>, style: Style, notice: Notice, add: AddText): void {
  // parseDeck allows only a label and one bar chart here.
  if (block.type === "paragraph") return addLabel(block, add);
  const lines = plainLines(block, style.variants, notice, block.position?.start.line ?? region.line, `region "${region.name}"`);
  if (isBarChart(block)) addPlainChart(lines, add);
  else add("label", ...lines);
}

/** A bar chart as plain text: its lines start with its takeaway (src/chart.ts barChartTexts); the rest go under the unit line. */
function addPlainChart(lines: readonly string[], add: AddText): void {
  const [takeaway, ...rest] = lines;
  if (takeaway !== undefined) add("chart", takeaway);
  if (rest.length > 0) add("unit", ...rest);
}
