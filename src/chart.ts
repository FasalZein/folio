import type { Element, ElementContent, Properties } from "hast";
import * as echarts from "echarts";
import type { WrittenNumber } from "./components/definition";
import type { RoleName } from "./roles";

// D39: an HTML chart is SVG drawn by a chart library, ECharts, themed from
// roles. The build draws it on the server side (ECharts' SSR mode, no DOM, no
// network): ECharts lays the chart out and folio turns ECharts' SVG node
// tree into HTML nodes. Every colour and font is a role variable (D14), so a
// style changes the chart with no code change. D68: no grid lines, no legend
// box, a value on each bar, each series named in place. The takeaway, the
// highlight and the big total are folio text beside the chart, not parts of it.
//
// Ticket #35 part 1 draws a plain chart. The Gulf look (styles/gulf/DESIGN.md,
// "Chart rules", D74) replaces renderBarChartHtml, chartOption and
// BAR_CHART_CSS; barChartTexts and the data stay.

/** One series of a bar chart: its name, one value per category, and an optional unit printed after each value. */
export type BarSeries = { readonly name: string; readonly values: readonly WrittenNumber[]; readonly unit?: string | undefined };

/** A bar chart's data, after the schema check (src/components/bar-chart.ts). */
export type BarChart = {
  readonly takeaway: string;
  readonly categories: readonly string[];
  readonly series: readonly BarSeries[];
  /** One of the categories, or none. */
  readonly highlight?: string | undefined;
  /** The big total: its value as written and its label, or none. */
  readonly total?: { readonly value: string; readonly label: string } | undefined;
};

/** Marks the root element of every drawn chart. */
export const CHART_ATTRIBUTE = "data-chart";

const role = (name: RoleName) => `var(--${name})`;

/** The value label of one bar: the value as written, then the unit. */
function valueText(series: BarSeries, index: number): string {
  const value = series.values[index]!.written;
  return series.unit === undefined ? value : `${value} ${series.unit}`;
}

/** D68: with more than one series, each series is named in place, on its first bar. */
function barLabel(chart: BarChart, series: BarSeries, index: number): string {
  return chart.series.length > 1 && index === 0 ? `${series.name}: ${valueText(series, index)}` : valueText(series, index);
}

/** The one series line above the plot: a single series has no in-place name, so its name names the values. */
const unitLine = (chart: BarChart): string | undefined => (chart.series.length === 1 ? chart.series[0]!.name : undefined);

/** The highlighted category's values, one per series. */
function highlightTexts(chart: BarChart): string[] {
  if (chart.highlight === undefined) return [];
  const index = chart.categories.indexOf(chart.highlight);
  return [chart.highlight, ...chart.series.map((series) => valueText(series, index))];
}

/**
 * The text of a bar chart in the order the HTML prints it: the takeaway, the
 * unit line, the category names, each series' bar labels, then the highlight
 * and the total. The PowerPoint plain-text copy (src/deck-pptx.ts) prints
 * from it, so the text parity check (T4) holds.
 */
export function barChartTexts(chart: BarChart): string[] {
  const unit = unitLine(chart);
  return [
    chart.takeaway,
    ...(unit === undefined ? [] : [unit]),
    ...chart.categories,
    ...chart.series.flatMap((series) => series.values.map((_, i) => barLabel(chart, series, i))),
    ...highlightTexts(chart),
    ...(chart.total === undefined ? [] : [chart.total.value, chart.total.label]),
  ];
}

// The plain drawing lays the chart out in a box of these user units; the SVG
// then scales to the column width. A bar row is BAR_ROW_HEIGHT per series.
const DRAWING_WIDTH = 640;
const BAR_ROW_HEIGHT = 32;
const PLOT_PADDING = 8;
// ECharts measures text to make room for the labels. Its SSR mode has no font
// metrics, so it measures at this size; the printed size is a type role (CSS).
const LAYOUT_TEXT_SIZE = 14;
const LABEL_GAP = 6;

/** The ECharts option of the plain drawing: horizontal bars, categories top to bottom in source order. */
function chartOption(chart: BarChart): echarts.EChartsCoreOption {
  return {
    animation: false,
    grid: { left: PLOT_PADDING, right: PLOT_PADDING * 8, top: PLOT_PADDING, bottom: PLOT_PADDING, containLabel: true },
    // D68: no value axis, no grid lines, no legend box.
    xAxis: { type: "value", show: false, splitLine: { show: false } },
    yAxis: {
      type: "category",
      inverse: true,
      data: [...chart.categories],
      axisTick: { show: false },
      axisLine: { lineStyle: { color: role("muted") } },
      axisLabel: { color: role("ink"), fontSize: LAYOUT_TEXT_SIZE, margin: LABEL_GAP * 2 },
      splitLine: { show: false },
    },
    legend: { show: false },
    series: chart.series.map((series) => ({
      type: "bar",
      name: series.name,
      data: series.values.map((value, i) => ({
        value: value.value,
        // The highlighted category's bar takes the panel colour; the others the accent.
        itemStyle: { color: role(chart.categories[i] === chart.highlight ? "panel" : "accent") },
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
 * One SVG node as an HTML node. Text drops ECharts' inline font, so the CSS
 * sets it from a type role; ECharts' <style> (hover rules) is dropped.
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
  if (root !== undefined) {
    // The plot scales to the width of its column (CSS); the view box keeps ECharts' layout in proportion.
    delete properties.width;
    delete properties.height;
    properties.viewBox = `0 0 ${root.width} ${root.height}`;
    // In a deck region the plot shrinks to the height left (CSS); it keeps its proportion at the left.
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
function plotSvg(chart: BarChart): Element {
  const height = chart.categories.length * chart.series.length * BAR_ROW_HEIGHT + 2 * PLOT_PADDING;
  const instance = echarts.init(null, null, { renderer: "svg", ssr: true, width: DRAWING_WIDTH, height });
  try {
    instance.setOption(chartOption(chart));
    const painter = instance.getZr().painter as unknown as SvgPainter;
    const svg = svgToHast(painter.renderToVNode({ animation: false, willUpdate: false, compress: true }), { width: DRAWING_WIDTH, height });
    // The painter's root node is the <svg> element.
    return svg as Element;
  } finally {
    instance.dispose();
  }
}

const paragraph = (className: string, text: string): ElementContent => ({
  type: "element",
  tagName: "p",
  properties: { className: [className] },
  children: [{ type: "text", value: text }],
});

/** The plain chart block: the takeaway, the unit line, the plot, then the highlight and the total as text. */
export function renderBarChartHtml(chart: BarChart): Element {
  const unit = unitLine(chart);
  const highlight = highlightTexts(chart);
  return {
    type: "element",
    tagName: "figure",
    properties: { className: ["bar-chart"], [CHART_ATTRIBUTE]: "" },
    children: [
      paragraph("bar-chart-takeaway", chart.takeaway),
      ...(unit === undefined ? [] : [paragraph("bar-chart-unit", unit)]),
      plotSvg(chart),
      ...(highlight.length === 0 ? [] : [paragraph("bar-chart-highlight", highlight.join(" "))]),
      ...(chart.total === undefined ? [] : [paragraph("bar-chart-total", `${chart.total.value} ${chart.total.label}`)]),
    ],
  };
}

/** The plain look: roles only (D14). Chart text takes the label role; bar values take the body weight of the number role. */
export const BAR_CHART_CSS = `
.bar-chart { margin: 0 0 var(--space-5); break-inside: avoid; }
.bar-chart-takeaway { margin: 0 0 var(--space-3); font-family: var(--heading-family); font-size: var(--heading-size); font-weight: var(--heading-weight); line-height: var(--heading-line-height); letter-spacing: var(--heading-tracking); }
.bar-chart-unit, .bar-chart-highlight, .bar-chart-total { margin: var(--space-2) 0; font-family: var(--label-family); font-size: var(--label-size); font-weight: var(--label-weight); line-height: var(--label-line-height); letter-spacing: var(--label-tracking); color: var(--muted); }
.bar-chart-plot { display: block; width: 100%; height: auto; }
[data-region] > .bar-chart { display: flex; flex-direction: column; height: 100%; margin: 0; }
[data-region] > .bar-chart > .bar-chart-plot { flex: 1 1 0; min-height: 0; }
.bar-chart-plot text { font-family: var(--label-family); font-size: var(--label-size); font-weight: var(--label-weight); letter-spacing: var(--label-tracking); }
`;
