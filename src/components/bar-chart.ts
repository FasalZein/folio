import { barChartCss, barChartTexts, renderBarChartHtml, type BarChart } from "../chart";
import { TAKEAWAY_VARIANTS, takeawayMarkProblems, takeawayVariantCss } from "../chart-text";
import { defineComponent, type FieldProblem, type FieldValues } from "./definition";
import { mark } from "./mark";

// Ticket #35: the bar chart (D16, D39, D68, D69). A fenced data block gives
// the categories, one or more series, the takeaway (required, D69), and
// optionally one highlighted category and a big total. A value may come from
// the data file by key (D20). The drawing is in src/chart.ts.

const SCHEMA = {
  takeaway: { kind: "text", required: true },
  categories: { kind: "text-list", required: true },
  series: {
    kind: "list",
    item: {
      name: { kind: "text", required: true },
      values: { kind: "number-list", required: true },
      unit: { kind: "text", required: false },
    },
    required: true,
  },
  highlight: { kind: "text", required: false },
  "highlight-label": { kind: "text", required: false },
  total: { kind: "text", required: false },
  "total-label": { kind: "text", required: false },
} as const;

type BarChartFields = FieldValues<typeof SCHEMA>;

/** D77: a mark is the grey part of the takeaway (the chart block's title); in any other field it fails. */
function markProblems(fields: BarChartFields): FieldProblem[] {
  const texts: { path: FieldProblem["path"]; text: string | undefined }[] = [
    ...fields.categories.map((text, i) => ({ path: ["categories", i] as FieldProblem["path"], text })),
    ...fields.series.flatMap((series, i) => [
      { path: ["series", i, "name"] as FieldProblem["path"], text: series.name },
      { path: ["series", i, "unit"] as FieldProblem["path"], text: series.unit },
    ]),
    ...(["highlight", "highlight-label", "total", "total-label"] as const).map((key) => ({ path: [key] as FieldProblem["path"], text: fields[key] })),
  ];
  return takeawayMarkProblems(fields.takeaway, texts, "draws the second part of the title");
}

/** D17: the rules across fields: one value per category, distinct categories, a highlight that is a category, a total with its label, a highlight label with its highlight, marks only in the takeaway. */
function checkChart(fields: BarChartFields): FieldProblem[] {
  const problems: FieldProblem[] = markProblems(fields);
  const count = fields.categories.length;
  fields.categories.forEach((category, i) => {
    const first = fields.categories.indexOf(category);
    if (first < i) problems.push({ path: ["categories", i], reason: `"${category}" is a category already (categories[${first}]); each category needs its own name` });
  });
  fields.series.forEach((series, i) => {
    if (series.values.length !== count) problems.push({ path: ["series", i, "values"], reason: `has ${series.values.length} value${series.values.length === 1 ? "" : "s"} for ${count} categor${count === 1 ? "y" : "ies"}; give one value per category, in the order of categories` });
  });
  return [...problems, ...pairProblems(fields)];
}

/** The rules between field pairs: a highlight that is a category, a total with its label, a highlight label with its highlight. */
function pairProblems(fields: BarChartFields): FieldProblem[] {
  const problems: FieldProblem[] = [];
  if (fields.highlight !== undefined && !fields.categories.includes(fields.highlight)) {
    problems.push({ path: ["highlight"], reason: `"${fields.highlight}" is not one of the categories (${fields.categories.join(", ")})` });
  }
  if (fields.highlight === undefined && fields["highlight-label"] !== undefined) problems.push({ path: ["highlight-label"], reason: 'a highlight label needs its highlight: add "highlight"' });
  return [...problems, ...totalProblems(fields)];
}

/** A total with its label, and a total label with its total. */
function totalProblems(fields: BarChartFields): FieldProblem[] {
  if (fields.total !== undefined && fields["total-label"] === undefined) return [{ path: ["total"], reason: 'a total needs its label: add "total-label"' }];
  if (fields.total === undefined && fields["total-label"] !== undefined) return [{ path: ["total-label"], reason: 'a total label needs its total: add "total"' }];
  return [];
}

/** The chart data of checked fields. */
export function barChartData(fields: BarChartFields): BarChart {
  const label = fields["total-label"];
  return {
    takeaway: fields.takeaway,
    categories: fields.categories,
    series: fields.series,
    highlight: fields.highlight,
    highlightLabel: fields["highlight-label"],
    total: fields.total === undefined || label === undefined ? undefined : { value: fields.total, label },
  };
}

export const barChart = defineComponent({
  name: "bar-chart",
  purpose: `Shows values by category as bars, with a required takeaway sentence (its second part may be marked with :${mark.name}[words]), and optionally one highlighted category and a big total beside the chart.`,
  form: "fenced",
  example: {
    fields: {
      takeaway: `North Bay cut its wait the most, :${mark.name}[43 to 22 minutes]`,
      categories: ["North Bay", "Harbour", "Old Town"],
      series: [{ name: "Minutes saved, 2025 to 2026", values: [{ written: "21", value: 21 }, { written: "9", value: 9 }, { written: "7", value: 7 }], unit: "min" }],
      highlight: "North Bay",
      "highlight-label": "Saved at North Bay",
      total: "19 min",
      "total-label": "Network median, 2026",
    },
  },
  schema: SCHEMA,
  variants: TAKEAWAY_VARIANTS,
  variantHelp: {
    "title-takeaway":
      `horizontal bars ranked largest first by the first series; one value per category in each series, printed after the bar's end with the unit after it; a single series' name is the line above the plot, several series are each named on their first bar; highlight draws that category's bar in the panel colour, the other bars take the tile colour; the takeaway is the title of the chart block, set in the title role, its :${mark.name}[words] drawn as the title's second part; the highlight (labelled by highlight-label, else the category name) and the total are tiles beside the chart`,
    "heading-takeaway": `as title-takeaway, with the takeaway set in the heading role`,
  },
  check: checkChart,
  // A chart's text in the order its HTML drawing prints (src/chart.ts), as plain lines: the PowerPoint copy of a chart that is not native (#45 draws a single-series chart on a chart slide natively).
  plainText: (fields) => barChartTexts(barChartData(fields)),
  renderers: {
    html: {
      render: (content, _markdown, place, bodyWidth) => renderBarChartHtml(barChartData(content.fields), bodyWidth, place?.box),
      css: takeawayVariantCss(barChartCss),
    },
  },
});
