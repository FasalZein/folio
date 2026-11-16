import type { Element, ElementContent } from "hast";
import { takeawayMarkProblems, takeawayElement, takeawayText, withUnit } from "../chart-text";
import { DIAGRAM_CSS, DIAGRAM_DRAWING_ATTRIBUTE, TOO_SMALL_TEXT_SHARE } from "../diagram";
import { defineComponent, type FieldProblem, type FieldValues, type WrittenNumber } from "./definition";
import { mark } from "./mark";

// Ticket #33: nested arcs, a grid diagram (D36, D66). A fenced data block
// gives the arcs, outermost first, each a label and a value by number or data
// key (D20), and the takeaway sentence. D83: a value is a percent of a full
// ring; an optional unit prints after each value; one arc carries
// takeaway: true. The look is styles/gulf/DESIGN.md, "Diagram rules", "Nested
// arcs", and the approved stats page (D74): concentric rings with round ends
// from 12 o'clock, names and values in rows to the left, the takeaway under.

/** D74: the nested arcs shape holds at most four arcs. */
const MAX_ARCS = 4;
const FULL_RING = 100;

// DESIGN.md "Nested arcs": the rings are drawn in a box of 168 units; the stroke is 18 units and the rings are 24 units apart.
const BOX = 168;
const CENTRE = BOX / 2;
const STROKE = 18;
const RING_STEP = 24;
/** The rings' outer edge: the box edge less a margin of 1 unit. */
const OUTER_EDGE = CENTRE - 1;
/** The rings' inner edge with three arcs at the DESIGN.md sizes: the hole that four arcs keep too (D84). */
const INNER_EDGE = OUTER_EDGE - 3 * STROKE - 2 * (RING_STEP - STROKE);

/** The ring geometry for a number of arcs, in box units. */
type Rings = { readonly stroke: number; readonly step: number; readonly radii: readonly number[] };

/**
 * D84: one to three arcs keep the DESIGN.md sizes. Four arcs fit the band of
 * three (OUTER_EDGE to INNER_EDGE): the stroke and the gap shrink in the
 * DESIGN.md ratio, so the innermost ring keeps the same hole.
 */
function ringsFor(count: number): Rings {
  const gapShare = (RING_STEP - STROKE) / STROKE;
  const stroke = count <= 3 ? STROKE : (OUTER_EDGE - INNER_EDGE) / (count + (count - 1) * gapShare);
  const step = count <= 3 ? RING_STEP : stroke * (1 + gapShare);
  return { stroke, step, radii: Array.from({ length: count }, (_, i) => OUTER_EDGE - stroke / 2 - i * step) };
}

/**
 * D85: the shortest arc drawn, as a length of the ring in stroke widths
 * (before the round ends). A smaller value draws this long, so it reads as an
 * arc and not as a dot; its value text is exact. A value of 0 draws no arc.
 */
const SHORTEST_ARC_STROKES = 1.5;

/**
 * D85: each arc's drawn sweep, in percent of its ring: its value, or the
 * shortest arc when the value is shorter, but never more than the drawn sweep
 * of the arc around it. The minimum is a longer sweep on a smaller ring, so
 * without the cap a small inner value could draw past a larger outer one, and
 * the drawing would break the order that D83 checks.
 */
function drawnSweeps(values: readonly number[], radii: readonly number[], stroke: number): number[] {
  const sweeps: number[] = [];
  values.forEach((value, i) => {
    const shortest = (SHORTEST_ARC_STROKES * stroke * FULL_RING) / (2 * Math.PI * radii[i]!);
    const around = sweeps[i - 1] ?? FULL_RING;
    sweeps.push(value === 0 ? 0 : Math.min(Math.max(value, shortest), around));
  });
  return sweeps;
}

const SCHEMA = {
  takeaway: { kind: "text", required: true },
  unit: { kind: "text", required: false },
  arcs: {
    kind: "list",
    item: {
      label: { kind: "text", required: true },
      value: { kind: "number", required: true },
      takeaway: { kind: "flag", required: false },
    },
    required: true,
  },
} as const;

type NestedArcsFields = FieldValues<typeof SCHEMA>;

/** D17, D74, D77, D83: marks only in the takeaway; at most four arcs; each value 0 to 100; an inner value not over the one around it; exactly one takeaway arc. */
/** The value problems of arc i: a value that is not a percent, and one greater than the arc around it. */
function arcValueProblems(fields: NestedArcsFields, i: number): FieldProblem[] {
  const value = fields.arcs[i]!.value;
  const problems: FieldProblem[] = [];
  if (value.value < 0 || value.value > FULL_RING) problems.push({ path: ["arcs", i, "value"], reason: `${value.written} is not a percent from 0 to ${FULL_RING}; an arc's value is its share of a full ring` });
  const around = fields.arcs[i - 1];
  if (around !== undefined && value.value > around.value.value) problems.push({ path: ["arcs", i, "value"], reason: `${value.written} is greater than ${around.value.written}, the value of the arc around it (arcs[${i - 1}], "${around.label}"); write the arcs from the largest value to the smallest` });
  return problems;
}

function checkArcs(fields: NestedArcsFields): FieldProblem[] {
  const texts: { path: FieldProblem["path"]; text: string | undefined }[] = [{ path: ["unit"], text: fields.unit }, ...fields.arcs.map((arc, i) => ({ path: ["arcs", i, "label"] as FieldProblem["path"], text: arc.label }))];
  const problems: FieldProblem[] = takeawayMarkProblems(fields.takeaway, texts, "draws its second part in the muted colour");
  if (fields.arcs.length > MAX_ARCS) problems.push({ path: ["arcs", MAX_ARCS], reason: `the nested arcs hold at most ${MAX_ARCS} arcs, and this one has ${fields.arcs.length}` });
  let takeaway: number | undefined;
  fields.arcs.forEach((arc, i) => {
    problems.push(...arcValueProblems(fields, i));
    if (arc.takeaway !== true) return;
    if (takeaway === undefined) takeaway = i;
    else problems.push({ path: ["arcs", i, "takeaway"], reason: `only one arc can be the takeaway's, and arcs[${takeaway}] ("${fields.arcs[takeaway]!.label}") is already` });
  });
  if (takeaway === undefined) problems.push({ path: ["arcs"], reason: "one arc needs takeaway: true: the arc that the takeaway sentence is about" });
  return problems;
}

/** A value as it prints: as written, then the unit, spaced as the bar chart's (D84, src/chart-text.ts withUnit). */
const valueText = (value: WrittenNumber, unit: string | undefined) => withUnit(value.written, unit);

/** The text in the order the HTML prints it: each arc's label and value, outermost first, then the takeaway. The PowerPoint plain-text copy prints it. */
export function nestedArcsTexts(fields: NestedArcsFields): string[] {
  return [...fields.arcs.flatMap((arc) => [arc.label, valueText(arc.value, fields.unit)]), takeawayText(fields.takeaway)];
}

const element = (tagName: string, className: string, children: ElementContent[]): Element => ({ type: "element", tagName, properties: { className: [className] }, children });
const text = (value: string): ElementContent => ({ type: "text", value });
const circle = (radius: number, colour: string, share?: number, keepClear?: string): Element => ({
  type: "element",
  tagName: "circle",
  // pathLength 100 makes the dash length the percent; the rotation starts the arc at 12 o'clock and runs it clockwise.
  properties:
    share === undefined
      ? { cx: String(CENTRE), cy: String(CENTRE), r: String(radius), style: `stroke: var(--${colour});`, ...(keepClear === undefined ? {} : { [DIAGRAM_DRAWING_ATTRIBUTE]: keepClear }) }
      : { cx: String(CENTRE), cy: String(CENTRE), r: String(radius), pathLength: String(FULL_RING), transform: `rotate(-90 ${CENTRE} ${CENTRE})`, style: `stroke: var(--${colour}); stroke-dasharray: ${share} ${FULL_RING};` },
  children: [],
});

/** The Gulf drawing: one diagram card; the name rows and the rings side by side, then the takeaway sentence. */
function renderNestedArcs(fields: NestedArcsFields): Element {
  const { stroke, step, radii } = ringsFor(fields.arcs.length);
  const sweeps = drawnSweeps(fields.arcs.map((arc) => arc.value.value), radii, stroke);
  const rings: Element = {
    type: "element",
    tagName: "svg",
    // The names and values are the text of the diagram; the drawing repeats them, so it is hidden from assistive technology.
    properties: { className: ["nested-arcs-rings"], viewBox: `0 0 ${BOX} ${BOX}`, ariaHidden: "true", fill: "none", strokeLinecap: "round", strokeWidth: String(stroke) },
    children: [
      // #86: the outer ring keeps the names clear: the diagram fit check fails a name that runs under it. The square around it is empty in its corners.
      ...radii.map((r, i) => circle(r, "paper", undefined, i === 0 ? "rings" : undefined)),
      ...fields.arcs.flatMap((arc, i) => (arc.value.value === 0 ? [] : [circle(radii[i]!, arc.takeaway === true ? "panel" : "tile", sweeps[i]!)])),
    ],
  };
  const names = element(
    "div",
    "nested-arcs-names",
    fields.arcs.map((arc) => element("p", "nested-arcs-name", [text(`${arc.label} `), element("span", "nested-arcs-value", [text(valueText(arc.value, fields.unit))])])),
  );
  // D77: the takeaway's marked words are its grey part, as in the bar chart and the ranked bar list (src/chart-text.ts; the mark component styles .mark).
  const takeaway = takeawayElement("nested-arcs-takeaway", fields.takeaway);
  const root = element("figure", "diagram nested-arcs", [element("div", "nested-arcs-shape", [names, rings]), takeaway]);
  // The rows follow the rings (D84): each row is one ring step high and centred on the top of its ring.
  const rowStyle = `--ring-row: ${step / BOX}; --ring-top: ${(CENTRE - radii[0]! - step / 2) / BOX};`;
  // The diagram attribute lets the diagram text and fit checks read it (src/fixed-pages.ts DRAWN_ROOTS).
  return { ...root, properties: { ...root.properties, style: rowStyle, dataDiagram: "" } };
}

// The row text in a region that is too short keeps the floor of the timeline's
// pill text (src/diagram.ts TOO_SMALL_TEXT_SHARE): text at 0 px would leave
// the PDF, so it keeps a size that the diagram text check reports.

/**
 * The line height of a name row. A row is one line of text in a box of a
 * fixed height (one ring step), so the body role's line height (1.5, for
 * running text) would only shrink the text: four arcs (D84) take rows of
 * about 13 px on A4, which fit text at the body size less a little, above
 * the label role.
 */
const NAME_LINE_HEIGHT = 1.2;

/** The takeaway lines that a deck region keeps free under the rings. */
const TAKEAWAY_LINES = 1;

/**
 * The Gulf look, roles only (D14), inside the diagram card (DIAGRAM_CSS).
 * --arc-size is the rings' width: space-8 times 2.5 (160 px on A4, as on the
 * approved stats page). A name row is one ring step of it high
 * (--ring-row), so each row is centred on the top of its ring; the rows
 * start half a row above the first ring's top (--ring-top). Names and
 * values stay on one line; one that is too long runs past the card, or,
 * when the card leaves the name column narrower than its text, under the
 * rings (#86), and the diagram fit check fails it. In a deck region the card takes the region's
 * height and the rings take the height that the card's padding, the gap and
 * a takeaway of TAKEAWAY_LINES lines leave (a longer takeaway fails the
 * overflow check; rings wider than the region fail the diagram fit check
 * through their names); the row text shrinks with its row,
 * and the diagram text check fails it under the smallest type role (D66).
 */
const NESTED_ARCS_CSS = `
.nested-arcs { display: flex; flex-direction: column; gap: var(--space-5); --arc-size: calc(var(--space-8) * 2.5); }
.nested-arcs-shape { display: grid; grid-template-columns: minmax(0, max-content) var(--arc-size); justify-content: start; column-gap: var(--space-3); align-items: start; }
.nested-arcs-rings { display: block; width: var(--arc-size); height: var(--arc-size); }
.nested-arcs-names { display: grid; grid-auto-rows: calc(var(--arc-size) * var(--ring-row)); margin-top: calc(var(--arc-size) * var(--ring-top)); --arc-text-size: max(calc(var(--label-size) * ${TOO_SMALL_TEXT_SHARE}), min(var(--body-size), calc(var(--arc-size) * var(--ring-row) / ${NAME_LINE_HEIGHT}))); }
.nested-arcs-name { display: flex; align-items: center; justify-content: flex-end; margin: 0; white-space: nowrap; font-family: var(--body-family); font-size: var(--arc-text-size); font-weight: var(--body-weight); line-height: ${NAME_LINE_HEIGHT}; letter-spacing: var(--body-tracking); color: var(--ink); }
.nested-arcs-value { margin-left: var(--space-1); font-weight: 650; font-variant-numeric: tabular-nums lining-nums; }
.nested-arcs-takeaway { margin: 0; font-family: var(--heading-family); font-size: var(--heading-size); font-weight: 400; line-height: var(--heading-line-height); letter-spacing: var(--heading-tracking); color: var(--ink); text-wrap: balance; }
[data-region] > .nested-arcs { --arc-size: calc(var(--region-height) - 2 * var(--space-6) - var(--space-5) - ${TAKEAWAY_LINES} * var(--heading-size) * var(--heading-line-height)); }
[data-region] > .nested-arcs .nested-arcs-shape { flex: 1; min-height: 0; align-content: center; }
`;

export const nestedArcs = defineComponent({
  name: "nested-arcs",
  purpose: `Shows up to four percents as arcs one inside the other, each with its label and value, and a takeaway sentence under them (its second part may be marked with :${mark.name}[words]).`,
  form: "fenced",
  example: {
    fields: {
      takeaway: "Follow-up calls are furthest behind, with six weeks left.",
      unit: "%",
      arcs: [
        { label: "Vaccination", value: { written: "86", value: 86 }, takeaway: undefined },
        { label: "Screening", value: { written: "64", value: 64 }, takeaway: undefined },
        { label: "Follow-up calls", value: { written: "41", value: 41 }, takeaway: true },
      ],
    },
  },
  schema: SCHEMA,
  variants: ["plain"],
  variantHelp: {
    plain: `at most ${MAX_ARCS} arcs, outermost first; each value is a percent of a full ring (0 to 100) and no greater than the value of the arc around it; each arc starts at 12 o'clock and runs clockwise; the unit prints after each value, after a space when it starts with a letter ("21 min"), tight when it starts with a symbol ("86%"); four arcs take a thinner stroke so they fit the circle of three; the arc with takeaway true (exactly one) takes the panel colour, the others the tile colour; labels and values sit in rows to the left of the rings, the takeaway sentence under them, its :${mark.name}[words] drawn as its second part in the muted colour`,
  },
  check: checkArcs,
  // Until native PowerPoint arcs (DESIGN.md: the "arc" preset shape), plain lines.
  plainText: nestedArcsTexts,
  renderers: {
    html: {
      render: (content) => renderNestedArcs(content.fields),
      css: { plain: [DIAGRAM_CSS, NESTED_ARCS_CSS] },
    },
  },
});
