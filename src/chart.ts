import type { Element, ElementContent, Properties } from "hast";
import * as echarts from "echarts";
import type { PlaceBox, WrittenNumber } from "./components/definition";
import type { RoleName } from "./roles";

// D39: an HTML chart is SVG drawn by a chart library, ECharts, themed from
// roles. The build draws it on the server side (ECharts' SSR mode, no DOM, no
// network): ECharts lays the chart out and folio turns ECharts' SVG node
// tree into HTML nodes. Every colour and font is a role variable (D14), so a
// style changes the chart with no code change. D68: no grid lines, no legend
// box, a value on each bar, each series named in place. The takeaway, the
// highlight and the big total are folio text beside the chart, not parts of it.
//
// Ticket #35 part 2 draws the Gulf look (styles/gulf/DESIGN.md, "Chart
// rules", D74): ranked bars, the highlight bar in panel and the others in
// tile, values outside the bar ends, the takeaway as the block's title and
// the highlight and total as tiles beside the chart card.

/** One series of a bar chart: its name, one value per category, and an optional unit printed after each value. */
export type BarSeries = { readonly name: string; readonly values: readonly WrittenNumber[]; readonly unit?: string | undefined };

/** A bar chart's data, after the schema check (src/components/bar-chart.ts). */
export type BarChart = {
  readonly takeaway: string;
  readonly categories: readonly string[];
  readonly series: readonly BarSeries[];
  /** One of the categories, or none. */
  readonly highlight?: string | undefined;
  /** The highlight tile's label; when absent, the highlighted category's name. */
  readonly highlightLabel?: string | undefined;
  /** The big total: its value as written and its label, or none. */
  readonly total?: { readonly value: string; readonly label: string } | undefined;
};

/** Marks the root element of every drawn chart. */
export const CHART_ATTRIBUTE = "data-chart";

const role = (name: RoleName) => `var(--${name})`;

/**
 * D77, D78: the takeaway may mark words, `:mark[words]`; the chart block
 * draws them as the title's grey part (the mark component's styling). Only
 * the takeaway reads marks: src/components/bar-chart.ts fails one in any
 * other field. The words cannot hold a "]", as in a title.
 */
export const MARK = /:mark\[([^\]]*)\]/g;

/** The takeaway in parts, each plain or marked, in order. The ranked bar list (src/components/ranked-bar-list.ts) draws its takeaway with it too. */
export function takeawayParts(takeaway: string): { text: string; marked: boolean }[] {
  const parts: { text: string; marked: boolean }[] = [];
  let from = 0;
  for (const match of takeaway.matchAll(MARK)) {
    if (match.index > from) parts.push({ text: takeaway.slice(from, match.index), marked: false });
    parts.push({ text: match[1]!, marked: true });
    from = match.index + match[0].length;
  }
  if (from < takeaway.length) parts.push({ text: takeaway.slice(from), marked: false });
  return parts;
}

/** The takeaway as it prints: each mark's words in place. */
export const takeawayText = (takeaway: string): string => takeaway.replace(MARK, "$1");

/**
 * D84: a value as written, then its unit. A unit that starts with a letter
 * or a digit follows a space ("21 min", "21 2x": tight, a digit would join
 * the value into another number); one that starts with a symbol follows
 * tight ("86%"). The nested arcs print their values with it too.
 */
export function withUnit(written: string, unit: string | undefined): string {
  if (unit === undefined) return written;
  return /^[\p{L}\p{N}]/u.test(unit) ? `${written} ${unit}` : `${written}${unit}`;
}

/** The value label of one bar: the value as written, then the unit. */
const valueText = (series: BarSeries, index: number): string => withUnit(series.values[index]!.written, series.unit);

/** D68: with more than one series, each series is named in place, on its first bar. */
function barLabel(chart: BarChart, series: BarSeries, index: number): string {
  return chart.series.length > 1 && index === 0 ? `${series.name}: ${valueText(series, index)}` : valueText(series, index);
}

/** The one series line above the plot: a single series has no in-place name, so its name names the values. */
const unitLine = (chart: BarChart): string | undefined => (chart.series.length === 1 ? chart.series[0]!.name : undefined);

/**
 * Gulf "Chart rules": the bars are ranked, largest first by the first
 * series. A sort that keeps equal values in source order; the drawing and
 * barChartTexts both read the chart in this order.
 */
function ranked(chart: BarChart): BarChart {
  const order = chart.categories.map((_, i) => i).sort((a, b) => chart.series[0]!.values[b]!.value - chart.series[0]!.values[a]!.value);
  return {
    ...chart,
    categories: order.map((i) => chart.categories[i]!),
    series: chart.series.map((series) => ({ ...series, values: order.map((i) => series.values[i]!) })),
  };
}

/** The highlight tile: its label (default: the highlighted category), then the category's value in each series. */
function highlightTexts(chart: BarChart): string[] {
  if (chart.highlight === undefined) return [];
  const index = chart.categories.indexOf(chart.highlight);
  return [chart.highlightLabel ?? chart.highlight, ...chart.series.map((series) => valueText(series, index))];
}

/** The total tile: its label, then its value (the tile reading order: label, number). */
const totalTexts = (chart: BarChart): string[] => (chart.total === undefined ? [] : [chart.total.label, chart.total.value]);

/**
 * A bar chart's parts for a renderer that draws them itself (the native
 * PowerPoint chart, #45): the same texts as barChartTexts, ranked, and the
 * ranked numbers behind the bars.
 */
export type BarChartParts = {
  readonly takeaway: string;
  /** The highlight tile, and the highlighted bar's index in the ranked categories. */
  readonly highlight: { readonly label: string; readonly value: string; readonly index: number } | undefined;
  readonly total: { readonly label: string; readonly value: string } | undefined;
  /** The single series' name, printed above the plot; none with several series. */
  readonly unit: string | undefined;
  readonly categories: readonly string[];
  readonly series: readonly BarSeries[];
};

export function barChartParts(source: BarChart): BarChartParts {
  const chart = ranked(source);
  const [label, ...values] = highlightTexts(chart);
  return {
    takeaway: takeawayText(chart.takeaway),
    highlight: label === undefined ? undefined : { label, value: values.join(" "), index: chart.categories.indexOf(chart.highlight!) },
    total: chart.total,
    unit: unitLine(chart),
    categories: chart.categories,
    series: chart.series,
  };
}

/**
 * The text of a bar chart in the order the HTML prints it: the takeaway, the
 * highlight and total tiles, the unit line, the category names (ranked),
 * then each series' bar labels. The PowerPoint plain-text copy
 * (the bar chart's plainText hook) prints from it, so the text parity check (T4) holds.
 */
export function barChartTexts(source: BarChart): string[] {
  const chart = ranked(source);
  const unit = unitLine(chart);
  return [
    takeawayText(chart.takeaway),
    ...highlightTexts(chart),
    ...totalTexts(chart),
    ...(unit === undefined ? [] : [unit]),
    ...chart.categories,
    ...chart.series.flatMap((series) => series.values.map((_, i) => barLabel(chart, series, i))),
  ];
}

// ECharts lays the plot out in user units. Its SSR mode has no font metrics:
// it estimates text widths at LAYOUT_TEXT_SIZE, and the SVG text keeps that
// size in user units. The CSS then sets the plot's width to
// DRAWING_WIDTH / LAYOUT_TEXT_SIZE body sizes (BAR_CHART_CSS), so one user unit
// prints at body-size / LAYOUT_TEXT_SIZE and the chart text prints at the body
// role size (D66), in a page and in a deck (D73). Where the place is narrower,
// the plot shrinks and the diagram text check (src/fixed-pages.ts
// measureDiagramText) fails the build.
const DRAWING_WIDTH = 420;
const LAYOUT_TEXT_SIZE = 14;
/** The plot's printed width in body sizes; BAR_CHART_CSS writes it as a unitless factor of --body-size. */
const BODY_SIZES_WIDE = DRAWING_WIDTH / LAYOUT_TEXT_SIZE;
const ROW_HEIGHT = 44;
const BAR_THICKNESS = 20;
const PLOT_PADDING = 4;
const LABEL_GAP = 10;
// A category name wraps at this width (Craft floor: wrap before truncating); its row grows by a line per wrap.
const NAME_WIDTH = 130;
const NAME_LINE_HEIGHT = 18;
// The SSR text estimate of zrender for a sans face, per character, in text sizes; used only to count wrapped name lines.
const CHARACTER_WIDTH = 0.56;

/** A text's estimated width in user units at LAYOUT_TEXT_SIZE. */
const textWidth = (text: string): number => text.length * CHARACTER_WIDTH * LAYOUT_TEXT_SIZE;

/** The lines a category name takes at NAME_WIDTH, by the character estimate. */
const nameLines = (name: string): number => Math.max(1, Math.ceil(textWidth(name) / NAME_WIDTH));

// D81: on the chart slide layout the card fills the box the layout gives it
// (src/deck-render.ts), and the plot is drawn to fill the card: as wide as the
// card's inside at one body size per LAYOUT_TEXT_SIZE user units, so its text
// stays at the body role size, with the rows sharing the card's height. The
// card's padding there is the approved slide's, in rem (BAR_CHART_CSS).
export const PLACED_PADDING_REM = { top: 2, side: 2, bottom: 1.5 } as const;
/** The margin under the unit line in a placed card, in rem (BAR_CHART_CSS .bar-chart-unit). */
export const UNIT_MARGIN_REM = 1;
/** A placed single-series bar is this share of its row, as on the approved slide (40 of 92 px); the PowerPoint chart's gap width follows it. */
export const PLACED_BAR_SHARE = 0.43;
/** Room left under a placed plot so that rounding never pushes it past the card, in body sizes. */
const PLACED_SLACK = 0.25;
/** The class of a chart block drawn in a box that a slide layout gives it. */
const PLACED_CLASS = "bar-chart-placed";

/** The plot's drawing size in user units, and its bar height. */
type PlotSize = { width: number; height: number; bar: number };

/** The plot size: fixed rows on a page; rows that share a placed card's height. */
function plotSize(chart: BarChart, place: PlaceBox | undefined): PlotSize {
  const natural = rowHeight(chart);
  if (place === undefined) return { width: DRAWING_WIDTH, height: chart.categories.length * natural + 2 * PLOT_PADDING, bar: BAR_THICKNESS };
  const unit = unitLine(chart) === undefined ? 0 : place.lineHeight + UNIT_MARGIN_REM * place.rem;
  const insideHigh = place.height - (PLACED_PADDING_REM.top + PLACED_PADDING_REM.bottom) * place.rem - unit - PLACED_SLACK;
  const width = (place.width - 2 * PLACED_PADDING_REM.side * place.rem) * LAYOUT_TEXT_SIZE;
  // Too many rows for the card keep their natural height; the overflow check then names the region.
  const row = Math.max(natural, (insideHigh * LAYOUT_TEXT_SIZE - 2 * PLOT_PADDING) / chart.categories.length);
  const bar = chart.series.length === 1 ? Math.max(BAR_THICKNESS, row * PLACED_BAR_SHARE) : BAR_THICKNESS;
  return { width, height: chart.categories.length * row + 2 * PLOT_PADDING, bar };
}

/** One bar row's height: room for the bars of every series and for the wrapped category name. */
function rowHeight(chart: BarChart): number {
  const lines = Math.max(...chart.categories.map(nameLines));
  return Math.max(ROW_HEIGHT * chart.series.length, lines * NAME_LINE_HEIGHT + 2 * LABEL_GAP);
}

/** The ECharts option of the Gulf drawing: horizontal bars, ranked top to bottom, values outside the bar ends. */
function chartOption(chart: BarChart, bar: number): echarts.EChartsCoreOption {
  // The largest bar reaches the end of the plot, as on the approved slide: ECharts would round the axis up to a nice number.
  const largest = Math.max(...chart.series.flatMap((series) => series.values.map((value) => value.value)));
  return {
    animation: false,
    // The grid leaves room for the names at the left and the value labels at the right (by the estimate, as ECharts' own containLabel does, which misses labels outside the bars).
    grid: {
      left: PLOT_PADDING + LABEL_GAP + Math.min(NAME_WIDTH, Math.max(...chart.categories.map(textWidth))),
      right: PLOT_PADDING + LABEL_GAP + Math.max(...chart.series.flatMap((series) => series.values.map((_, i) => textWidth(barLabel(chart, series, i))))),
      top: PLOT_PADDING,
      bottom: PLOT_PADDING,
      // ECharts 6 grows the grid's outer bounds around the axis labels by default; these margins already hold them.
      outerBoundsMode: "none",
    },
    // D68: no value axis, no grid lines, no legend box.
    xAxis: { type: "value", show: false, splitLine: { show: false }, ...(largest > 0 ? { max: largest } : {}) },
    yAxis: {
      type: "category",
      inverse: true,
      data: [...chart.categories],
      axisTick: { show: false },
      // The axis line is muted at the line weight (CSS: .bar-chart-plot path stroke width).
      axisLine: { lineStyle: { color: role("muted") } },
      axisLabel: { color: role("ink"), fontSize: LAYOUT_TEXT_SIZE, margin: LABEL_GAP, width: NAME_WIDTH, overflow: "break", lineHeight: NAME_LINE_HEIGHT },
      splitLine: { show: false },
    },
    legend: { show: false },
    series: chart.series.map((series) => ({
      type: "bar",
      name: series.name,
      barWidth: bar,
      // Square bar ends (DESIGN: a native PowerPoint chart cannot round them).
      data: series.values.map((value, i) => ({
        value: value.value,
        // The highlighted category's bar takes the panel colour; the others the tile colour (D74).
        itemStyle: { color: role(chart.categories[i] === chart.highlight ? "panel" : "tile") },
      })),
      label: {
        show: true,
        position: "right",
        distance: LABEL_GAP,
        color: role("ink"),
        fontSize: LAYOUT_TEXT_SIZE,
        formatter: (params: { dataIndex: number }) => barLabel(chart, series, params.dataIndex),
      },
    })),
  };
}

/** The part of zrender's SVG node that the build reads (zrender/lib/svg/core.ts, SVGVNode). */
type SvgNode = { tag: string; attrs: Record<string, string | number | boolean | undefined>; children?: SvgNode[]; text?: string };

/** The SSR painter's node tree; renderToVNode is how ECharts' own renderToSVGString starts. */
type SvgPainter = { renderToVNode(options: { animation: boolean; willUpdate: boolean; compress: boolean }): SvgNode };

/** ECharts' own attributes that folio does not print: hover styling, its data marks, and the namespace attributes that inline SVG in HTML does not need. */
const DROPPED_ATTRIBUTE = /^(ecmeta_|class$|pointer-events$|xmlns|xml:|version$|baseProfile$)/;

/**
 * One SVG node as an HTML node. Text drops ECharts' inline font and keeps
 * its layout size as a user-unit attribute (the CSS sets the face and weight
 * from roles); ECharts' <style> (hover rules) is dropped.
 */
function svgToHast(node: SvgNode, root: { width: number; height: number } | undefined): ElementContent | undefined {
  if (node.tag === "style") return undefined;
  const properties: Properties = {};
  for (const [name, value] of Object.entries(node.attrs)) {
    if (value === undefined || value === false) continue;
    if (name === "style" && node.tag === "text") continue;
    if (DROPPED_ATTRIBUTE.test(name)) continue;
    properties[name] = String(value);
  }
  if (node.tag === "text") properties.fontSize = String(LAYOUT_TEXT_SIZE);
  if (root !== undefined) {
    // The view box keeps ECharts' layout; the CSS sets the printed width.
    delete properties.width;
    delete properties.height;
    properties.viewBox = `0 0 ${root.width} ${root.height}`;
    properties.preserveAspectRatio = "xMinYMin meet";
    properties.className = ["bar-chart-plot"];
  }
  const children: ElementContent[] = node.text === undefined ? [] : [{ type: "text", value: node.text }];
  for (const child of node.children ?? []) {
    const converted = svgToHast(child, undefined);
    if (converted !== undefined) children.push(converted);
  }
  return { type: "element", tagName: node.tag, properties, children };
}

/** The chart plot as SVG, drawn by ECharts on the server side. */
function plotSvg(chart: BarChart, size: PlotSize): Element {
  const { width, height } = size;
  const instance = echarts.init(null, null, { renderer: "svg", ssr: true, width, height });
  try {
    instance.setOption(chartOption(chart, size.bar));
    const painter = instance.getZr().painter as unknown as SvgPainter;
    const svg = svgToHast(painter.renderToVNode({ animation: false, willUpdate: false, compress: true }), { width, height });
    // The painter's root node is the <svg> element.
    return svg as Element;
  } finally {
    instance.dispose();
  }
}

const element = (tagName: string, className: string, children: ElementContent[]): Element => ({ type: "element", tagName, properties: { className: [className] }, children });
const paragraph = (className: string, text: string): Element => element("p", className, [{ type: "text", value: text }]);

/** One tile beside the chart: its label, then its value in the number role. */
const tile = (className: string, label: string, value: string): Element =>
  element("div", `bar-chart-tile ${className}`, [paragraph("bar-chart-tile-label", label), paragraph("bar-chart-tile-value", value)]);

/**
 * The Gulf chart block (styles/gulf/DESIGN.md "Chart rules", D74): the
 * takeaway as its title, the highlight (tint) and total (white) tiles beside
 * the chart, and the chart card with its unit line and plot.
 */
export function renderBarChartHtml(source: BarChart, place?: PlaceBox): Element {
  const chart = ranked(source);
  const unit = unitLine(chart);
  const highlight = highlightTexts(chart);
  const tiles = [
    ...(highlight.length === 0 ? [] : [tile("bar-chart-tile-highlight", highlight[0]!, highlight.slice(1).join(" "))]),
    ...(chart.total === undefined ? [] : [tile("bar-chart-tile-total", chart.total.label, chart.total.value)]),
  ];
  return {
    type: "element",
    tagName: "figure",
    properties: { className: place === undefined ? ["bar-chart"] : ["bar-chart", PLACED_CLASS], [CHART_ATTRIBUTE]: "" },
    children: [
      element(
        "p",
        "bar-chart-takeaway",
        takeawayParts(chart.takeaway).map(({ text, marked }): ElementContent => (marked ? element("span", "mark", [{ type: "text", value: text }]) : { type: "text", value: text })),
      ),
      ...(tiles.length === 0 ? [] : [element("div", "bar-chart-tiles", tiles)]),
      element("div", "bar-chart-card", [...(unit === undefined ? [] : [paragraph("bar-chart-unit", unit)]), plotSvg(chart, plotSize(chart, place))]),
    ],
  };
}

/**
 * The Gulf look: roles only (D14). The takeaway takes the title role; the
 * tiles follow the stat tiles (label, then the number role); the card is the
 * one card of the style. Plot text takes the body face; values weight 650
 * (DESIGN "Chart rules"). With tiles, the chart block is two columns: the
 * tiles beside the chart card, as on the approved slide.
 */
export const BAR_CHART_CSS = `
.bar-chart { margin: 0 0 var(--space-5); break-inside: avoid; display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 2fr); grid-template-areas: "title title" "tiles card"; gap: var(--space-4) var(--grid-gutter); align-items: start; }
.bar-chart:not(:has(.bar-chart-tiles)) { grid-template-columns: minmax(0, 1fr); grid-template-areas: "title" "card"; }
.bar-chart-takeaway { grid-area: title; margin: 0; font-family: var(--title-family); font-size: var(--title-size); font-weight: var(--title-weight); line-height: var(--title-line-height); letter-spacing: var(--title-tracking); text-wrap: balance; }
.bar-chart-tiles { grid-area: tiles; display: grid; gap: var(--grid-gutter); }
.bar-chart-tile { border-radius: var(--radius-card); padding: var(--space-5); background: var(--card); color: var(--ink); }
.bar-chart-tile-highlight { background: var(--tile); }
.bar-chart-tile-label { margin: 0; font-family: var(--label-family); font-size: var(--label-size); font-weight: var(--label-weight); line-height: var(--label-line-height); letter-spacing: var(--label-tracking); }
.bar-chart-tile-value { margin: var(--space-3) 0 0; font-family: var(--number-family); font-size: var(--number-size); font-weight: var(--number-weight); line-height: var(--number-line-height); letter-spacing: var(--number-tracking); font-variant-numeric: tabular-nums lining-nums; }
.bar-chart-card { grid-area: card; min-width: 0; border-radius: var(--radius-card); padding: var(--space-5); background: var(--card); }
.bar-chart-unit { margin: 0 0 var(--space-4); font-family: var(--body-family); font-size: var(--body-size); font-weight: var(--body-weight); line-height: var(--body-line-height); letter-spacing: var(--body-tracking); color: var(--muted); }
.bar-chart-plot { display: block; width: calc(var(--body-size) * ${BODY_SIZES_WIDE}); max-width: 100%; height: auto; }
.bar-chart-plot text { font-family: var(--body-family); font-weight: var(--body-weight); letter-spacing: var(--body-tracking); }
.bar-chart-plot text[text-anchor="start"], .bar-chart-plot text:not([text-anchor]) { font-weight: 650; }
.bar-chart-plot path[stroke]:not([stroke="none"]) { stroke-width: var(--line-weight); }
[data-region] > .bar-chart { height: 100%; margin: 0; }
.${PLACED_CLASS} .bar-chart-card { padding: ${PLACED_PADDING_REM.top}rem ${PLACED_PADDING_REM.side}rem ${PLACED_PADDING_REM.bottom}rem; }
.${PLACED_CLASS} .bar-chart-unit { margin-bottom: ${UNIT_MARGIN_REM}rem; }
.${PLACED_CLASS} .bar-chart-plot { width: 100%; }
`;
