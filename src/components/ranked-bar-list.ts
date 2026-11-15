import type { Element, ElementContent } from "hast";
import { CHART_ATTRIBUTE, MARK, takeawayParts, takeawayText } from "../chart";
import { defineComponent, type FieldProblem, type FieldValues, type WrittenNumber } from "./definition";

// Ticket #36: the ranked bar list (D16, D45, D68, D69, D74). A fenced data
// block gives the rows (a label and a value each, the value by number or by
// data key, D20), one big total with its caption, and the takeaway (required,
// D69: a chart in the glossary sense). folio draws it itself in HTML, with no
// chart library. The look is styles/gulf/DESIGN.md, "Chart rules", "Ranked
// bar list (drawn by folio)": the takeaway is the block's title, the big total
// comes first in the card, then one row per value, ranked largest first.

const SCHEMA = {
  takeaway: { kind: "text", required: true },
  total: { kind: "text", required: true },
  "total-caption": { kind: "text", required: true },
  rows: {
    kind: "list",
    item: {
      label: { kind: "text", required: true },
      value: { kind: "number", required: true },
    },
    required: true,
  },
} as const;

type RankedBarListFields = FieldValues<typeof SCHEMA>;

/** One row of the list: its label and its value as written. */
export type RankedRow = { readonly label: string; readonly value: WrittenNumber };

// The layer rule check reads every string as CSS, and "mark" is a CSS colour name: the help text writes it through this constant (AGENTS.md).
const MARK_NAME = "mark";

/** D17: marks only in the takeaway (D77), and no value below 0: a pill cannot draw one. */
function checkList(fields: RankedBarListFields): FieldProblem[] {
  const texts: { path: FieldProblem["path"]; text: string }[] = [
    { path: ["total"], text: fields.total },
    { path: ["total-caption"], text: fields["total-caption"] },
    ...fields.rows.map((row, i) => ({ path: ["rows", i, "label"] as FieldProblem["path"], text: row.label })),
  ];
  const problems: FieldProblem[] = texts
    .filter(({ text }) => new RegExp(MARK.source).test(text))
    .map(({ path }) => ({ path, reason: `a :${MARK_NAME} is allowed only in the takeaway, where it draws the second part of the title; write these words without it` }));
  fields.rows.forEach((row, i) => {
    if (row.value.value < 0) problems.push({ path: ["rows", i, "value"], reason: `${row.value.written} is below 0; a ranked bar list draws only values of 0 and more` });
  });
  return problems;
}

/** The rows largest value first. The sort keeps equal values in source order; the drawing and the plain text both read this order. */
function ranked(rows: readonly RankedRow[]): RankedRow[] {
  return [...rows].sort((a, b) => b.value.value - a.value.value);
}

/**
 * The text of a ranked bar list in the order the HTML prints it: the
 * takeaway, the total and its caption, then each row's label and value,
 * ranked. The PowerPoint plain-text copy (the plainText hook below) prints from it, so
 * the text parity check (T4) holds.
 */
export function rankedBarListTexts(fields: RankedBarListFields): string[] {
  return [takeawayText(fields.takeaway), fields.total, fields["total-caption"], ...ranked(fields.rows).flatMap((row) => [row.label, row.value.written])];
}

const element = (tagName: string, className: string, children: ElementContent[], style?: string): Element => ({
  type: "element",
  tagName,
  properties: style === undefined ? { className: [className] } : { className: [className], style },
  children,
});
const text = (value: string): ElementContent => ({ type: "text", value });

/** The Gulf drawing: the takeaway as title, then the card with the big total and one row per value (label, pill track and fill, value). */
function renderRankedBarList(fields: RankedBarListFields): Element {
  const rows = ranked(fields.rows);
  const largest = rows[0]!.value.value;
  return {
    type: "element",
    tagName: "figure",
    // The chart attribute lets the diagram text and fit checks read the list (src/fixed-pages.ts DRAWN_ROOTS).
    properties: { className: ["ranked-bar-list"], [CHART_ATTRIBUTE]: "" },
    children: [
      element(
        "p",
        "ranked-bar-list-takeaway",
        takeawayParts(fields.takeaway).map(({ text: words, marked }) => (marked ? element("span", "mark", [text(words)]) : text(words))),
      ),
      element("div", "ranked-bar-list-card", [
        element("p", "ranked-bar-list-total", [element("span", "ranked-bar-list-total-value", [text(fields.total)]), text(" "), element("span", "ranked-bar-list-total-caption", [text(fields["total-caption"])])]),
        element(
          "div",
          "ranked-bar-list-rows",
          rows.flatMap((row, i) => [
            element("span", "ranked-bar-list-label", [text(row.label)]),
            // A fill's length is its share of the largest value; all zeros draw empty tracks.
            element("span", "ranked-bar-list-track", [element("span", i === 0 ? "ranked-bar-list-fill ranked-bar-list-fill-top" : "ranked-bar-list-fill", [], `--share: ${largest > 0 ? row.value.value / largest : 0}`)]),
            element("span", "ranked-bar-list-value", [text(row.value.written)]),
          ]),
        ),
      ]),
    ],
  };
}

/**
 * The Gulf look: roles only (D14). The takeaway takes the title role, as the
 * bar chart's; the card is the one card of the style. The total takes the
 * number role, its caption body and muted. A row: the label (body), the pill
 * track (paper, space-4 plus space-1 high: 16 px on A4), the fill (the top
 * row panel, the others tile), the value (body, weight 650). Labels wrap
 * (Craft floor); values stay whole. In a deck region the block takes the
 * region's height and the rows spread evenly over the card.
 */
const RANKED_BAR_LIST_CSS = `
.ranked-bar-list { margin: 0 0 var(--space-5); break-inside: avoid; display: flex; flex-direction: column; gap: var(--space-4); }
.ranked-bar-list-takeaway { margin: 0; font-family: var(--title-family); font-size: var(--title-size); font-weight: var(--title-weight); line-height: var(--title-line-height); letter-spacing: var(--title-tracking); text-wrap: balance; }
.ranked-bar-list-card { flex: 1; display: flex; flex-direction: column; gap: var(--space-4); border-radius: var(--radius-card); padding: var(--space-5); background: var(--card); color: var(--ink); }
.ranked-bar-list-total { margin: 0; display: flex; flex-wrap: wrap; align-items: baseline; column-gap: var(--space-3); }
.ranked-bar-list-total-value { font-family: var(--number-family); font-size: var(--number-size); font-weight: var(--number-weight); line-height: var(--number-line-height); letter-spacing: var(--number-tracking); font-variant-numeric: tabular-nums lining-nums; }
.ranked-bar-list-total-caption { font-family: var(--body-family); font-size: var(--body-size); font-weight: var(--body-weight); line-height: var(--body-line-height); letter-spacing: var(--body-tracking); color: var(--muted); }
.ranked-bar-list-rows { flex: 1; display: grid; grid-template-columns: fit-content(40%) minmax(var(--space-8), 1fr) max-content; gap: var(--space-4); align-items: center; align-content: space-evenly; font-family: var(--body-family); font-size: var(--body-size); font-weight: var(--body-weight); line-height: var(--body-line-height); letter-spacing: var(--body-tracking); }
.ranked-bar-list-track { display: block; height: calc(var(--space-4) + var(--space-1)); border-radius: var(--radius-chip); background: var(--paper); }
.ranked-bar-list-fill { display: block; width: calc(100% * var(--share)); height: 100%; border-radius: var(--radius-chip); background: var(--tile); }
.ranked-bar-list-fill-top { background: var(--panel); }
.ranked-bar-list-value { text-align: end; font-weight: 650; white-space: nowrap; font-variant-numeric: tabular-nums lining-nums; }
[data-region] > .ranked-bar-list { height: 100%; margin: 0; }
`;

export const rankedBarList = defineComponent({
  name: "ranked-bar-list",
  purpose: `Shows values as a ranked list of bars with one big total above them and a required takeaway sentence (its second part may be marked with :${MARK_NAME}[words]).`,
  form: "fenced",
  example: {
    fields: {
      takeaway: `Chronic care brought the most visits, :${MARK_NAME}[14,900 of 48,200]`,
      total: "48,200",
      "total-caption": "visits in total",
      rows: [
        { label: "Minor injury", value: { written: "9,800", value: 9800 } },
        { label: "Chronic care", value: { written: "14,900", value: 14900 } },
        { label: "Child health", value: { written: "8,300", value: 8300 } },
      ],
    },
  },
  schema: SCHEMA,
  variants: ["plain"],
  variantHelp: {
    plain: `the takeaway is the title of the block, its :${MARK_NAME}[words] drawn as the title's second part; in the card the total comes first in the number role, its caption after it; then one row per value, largest first whatever the source order (equal values keep their order): the label, a pill whose length is the value's share of the largest, the value as written; the top row's pill takes the panel colour, the others the tile colour`,
  },
  check: checkList,
  // Until native charts (#45), plain lines.
  plainText: rankedBarListTexts,
  renderers: {
    html: {
      render: (content) => renderRankedBarList(content.fields),
      css: { plain: RANKED_BAR_LIST_CSS },
    },
  },
});
