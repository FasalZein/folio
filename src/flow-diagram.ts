import type { Element, ElementContent } from "hast";
import { ROLES, type RoleName, type TypeRoleName } from "./roles";

// Ticket #34 (D37, D66, D67): the diagram data of a flow diagram and its HTML
// drawing. Pele places the nodes, lines and line labels (src/flow-placement.ts);
// this data holds those places in Pele's units and nothing of Pele's drawing.
// Each renderer (HTML now, PowerPoint later, D11) draws from this data only.

/** A point in the diagram's units (Pele's), from the top left corner. */
export type FlowPoint = { readonly x: number; readonly y: number };

/** A box in the diagram's units: its top left corner and its size. */
export type FlowBox = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

/**
 * What a node is in the flow, read from its lines (DESIGN.md "Diagram rules"
 * draws each kind its own way): the start is the first node with no line in
 * (one per diagram), an outcome has no line out, a question has more than one
 * line out, and a step has one.
 */
export type FlowNodeKind = "start" | "step" | "question" | "outcome";

/** A node: its id in the flow source, its kind, its box and its text, one entry per line as Pele wrapped it. */
export type FlowNode = { readonly id: string; readonly kind: FlowNodeKind; readonly box: FlowBox; readonly lines: readonly string[] };

/**
 * A line from one node to another: orthogonal points, the first at the source
 * node and the last at the target node's edge (the arrow tip when arrow is
 * true). Lines are not glued to the nodes (D66).
 */
export type FlowLine = { readonly from: string; readonly to: string; readonly arrow: boolean; readonly points: readonly FlowPoint[] };

/**
 * A line label: the index of its line in FlowDiagram.lines, the width of its
 * text on one line (at labelUnits), and its text. A renderer puts it on the
 * middle of its line (lineMiddle).
 */
export type FlowLabel = { readonly line: number; readonly width: number; readonly text: string };

/**
 * A flow diagram (D67) in Pele's units: its size, the size of node text and
 * of label text that Pele placed them for, and its nodes (in source order),
 * lines and labels. A renderer scales all of it by one factor to fill its
 * region (D66), the text included, so every text keeps its place.
 */
export type FlowDiagram = {
  /** Who placed it: Pele (D66), or folio's column grid for a question chain (D89, src/flow-columns.ts). */
  readonly layout: "pele" | "columns";
  readonly width: number;
  readonly height: number;
  readonly textUnits: number;
  readonly labelUnits: number;
  readonly nodes: readonly FlowNode[];
  readonly lines: readonly FlowLine[];
  readonly labels: readonly FlowLabel[];
};

/** One drawn text of a flow diagram, in reading order: a node or a line label. */
export type FlowText = { readonly kind: "node"; readonly node: FlowNode } | { readonly kind: "label"; readonly label: FlowLabel };

/**
 * The texts of a flow diagram in reading order: each node, then the labels of
 * the lines that leave it, in line order. The HTML renderer writes its text in
 * this order and the PowerPoint plain-text copy is made from it, so the text
 * parity check (T4) holds.
 */
export function flowTexts(diagram: FlowDiagram): FlowText[] {
  return diagram.nodes.flatMap((node): FlowText[] => [
    { kind: "node", node },
    ...diagram.labels.filter((label) => diagram.lines[label.line]?.from === node.id).map((label): FlowText => ({ kind: "label", label })),
  ]);
}

/** The words of one flow text, as the plain-text copy prints them. */
export const flowTextWords = (text: FlowText): string => (text.kind === "node" ? text.node.lines.join(" ") : text.label.text);

type ColourRole = Extract<RoleName, "paper" | "ink" | "card" | "tile" | "panel" | "panel-ink">;

/**
 * THE RENDERER SEAM: every role a flow diagram is drawn with sits in this
 * table and in FLOW_DIAGRAM_CSS below (DESIGN.md "Diagram rules"): one fill
 * per node kind, ink lines at the line weight role with a filled arrowhead,
 * labels as ink pills. The places come from the data and do not change with
 * the look.
 */
export const FLOW_LOOK: {
  readonly node: { readonly [K in FlowNodeKind]: { readonly fill: ColourRole; readonly text: ColourRole } };
  readonly nodeRole: TypeRoleName;
  readonly label: { readonly fill: ColourRole; readonly text: ColourRole };
  readonly line: ColourRole;
} = {
  node: { start: { fill: "panel", text: "panel-ink" }, step: { fill: "card", text: "ink" }, question: { fill: "card", text: "ink" }, outcome: { fill: "tile", text: "ink" } },
  nodeRole: "heading",
  label: { fill: "ink", text: "paper" },
  line: "ink",
};

// DESIGN.md "Diagram rules" gives the line details in px of the approved
// page. Pele places the tree with node text at the heading role's print size
// in px (src/flow-placement.ts, fontSize 24), so one diagram unit is one px
// where the node text has its role size, and these lengths scale with the
// drawing.
/** The line starts this far from its source node. */
const LINE_START_GAP = 6;
/**
 * The line stops this far before the arrow tip, inside the arrowhead (4 units
 * plus 2.2 line weights long), so its square end does not show beside the
 * point of the arrowhead.
 */
const LINE_TUCK = 4;

/**
 * The flow diagram's styling, in roles only (D14). The diagram fills its
 * region in width or in height (D66): one unit of the diagram is
 * --flow-unit, the smaller of the region's width and height over the
 * diagram's, so the drawing touches two sides of the region. On a page it
 * takes the column width, but its node text is never larger than the node
 * text role: a small tree drawn to the full column would print its text far
 * larger than any heading. D129: on a page it also fits the page content
 * height (--page-content-height, src/render.ts), but its node text shrinks
 * no further than the smallest type role (--flow-text-min-size); a tree that
 * is still taller fails the diagram height check (src/fixed-pages.ts), so it
 * is never split over pages. Where no page height is set (a deck), the
 * height term falls back to the node text role term and changes nothing.
 * In a card (src/components/card.ts, a flex column) the card is never
 * taller than the page content height: its other blocks keep their height,
 * and the diagram takes the room they leave, from its natural height
 * (flex-basis) down to the height at the smallest type role (min-height);
 * the stage then fills the diagram box as in a slide region. Its bottom
 * margin has no weight, so the card's rule that its children have no
 * margin holds. A card in a card is not counted twice (not built).
 * Every text size is its Pele size in units, so the
 * text scales with the diagram; the diagram text check (D66) fails the build
 * when it falls under the smallest type role. The diagram sits on the paper,
 * not in a card (DESIGN.md "Diagram rules").
 */
export const FLOW_DIAGRAM_CSS = `
.flow-diagram { container-type: inline-size; break-inside: avoid; }
:where(.flow-diagram) { margin: 0 0 var(--space-5); }
[data-region] > .flow-diagram { container-type: size; height: 100%; margin: 0; }
.flow-stage { --flow-unit: min(100cqw / var(--flow-width), var(--flow-text-role-size) / var(--flow-text-units), max(var(--page-content-height, calc(var(--flow-text-role-size) * var(--flow-height) / var(--flow-text-units))) / var(--flow-height), var(--flow-text-min-size) / var(--flow-text-units))); position: relative; margin: 0 auto; width: calc(var(--flow-width) * var(--flow-unit)); height: calc(var(--flow-height) * var(--flow-unit)); }
[data-region] > .flow-diagram > .flow-stage { --flow-unit: min(100cqw / var(--flow-width), 100cqh / var(--flow-height)); margin: 0 auto; top: calc((100cqh - var(--flow-height) * var(--flow-unit)) / 2); }
.card:has(> .flow-diagram) { container-type: inline-size; box-sizing: border-box; max-height: var(--page-content-height); }
.card:has(> .flow-diagram) > :not(.flow-diagram) { flex-shrink: 0; }
.card > .flow-diagram { container-type: size; flex: 0 1 calc(var(--flow-height) * min(100cqw / var(--flow-width), var(--flow-text-role-size) / var(--flow-text-units))); min-height: calc(var(--flow-height) * min(100cqw / var(--flow-width), var(--flow-text-min-size) / var(--flow-text-units))); }
.card > .flow-diagram > .flow-stage { --flow-unit: min(100cqw / var(--flow-width), 100cqh / var(--flow-height)); }
.flow-lines { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
.flow-lines path { fill: none; stroke: var(--flow-line); stroke-width: var(--line-weight); vector-effect: non-scaling-stroke; }
.flow-arrow { position: absolute; --flow-arrow-length: calc(4 * var(--flow-unit) + 2.2 * var(--line-weight)); width: var(--flow-arrow-length); height: calc(1.2 * var(--flow-arrow-length)); background: var(--flow-line); clip-path: polygon(0 0, 100% 50%, 0 100%); transform-origin: 100% 50%; transform: translate(-100%, -50%) rotate(var(--flow-arrow-turn)); }
.flow-node { position: absolute; box-sizing: border-box; display: flex; flex-direction: column; align-items: center; justify-content: center; margin: 0; border-radius: var(--radius-card); font-family: var(--flow-text-role-family); font-weight: var(--flow-text-role-weight); letter-spacing: var(--flow-text-role-tracking); line-height: var(--flow-text-role-line-height); font-size: calc(var(--flow-text-units) * var(--flow-unit)); text-align: center; white-space: nowrap; }
.flow-node span { display: block; }
.flow-diagram[data-flow-layout="columns"] > .flow-stage { margin-left: 0; }
.flow-diagram[data-flow-layout="columns"] .flow-node { align-items: flex-start; text-align: left; padding: 0 calc(19 * var(--flow-unit)); }
.flow-label { position: absolute; margin: 0; transform: translate(-50%, -50%); padding: calc(0.15 * var(--label-size)) calc(0.7 * var(--label-size)); border-radius: var(--radius-chip); font-family: var(--label-family); font-weight: var(--label-weight); letter-spacing: var(--label-tracking); line-height: var(--label-line-height); font-size: var(--label-size); white-space: nowrap; }
`;

const percent = (value: number, of: number) => `${((value / of) * 100).toFixed(4)}%`;
const round = (value: number) => Number(value.toFixed(2));

/** The unit vector from one point towards another. */
function direction(from: FlowPoint, to: FlowPoint): FlowPoint {
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  return { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
}

const along = (point: FlowPoint, u: FlowPoint, by: number): FlowPoint => ({ x: point.x + u.x * by, y: point.y + u.y * by });

/**
 * The drawn points of a line (DESIGN.md "Diagram rules"): it starts
 * LINE_START_GAP from its source node; the last point stays the arrow tip.
 * A first segment shorter than the gap keeps its start.
 */
export function drawnPoints(line: FlowLine): FlowPoint[] {
  const points = [...line.points];
  const [first, second] = points;
  if (first !== undefined && second !== undefined && Math.hypot(second.x - first.x, second.y - first.y) > LINE_START_GAP) points[0] = along(first, direction(first, second), LINE_START_GAP);
  return points;
}

/**
 * Where a line's label pill sits (DESIGN.md "Diagram rules": a filled pill
 * chip on the middle of the line): the middle of the line's longest drawn
 * segment. On a straight line that is the middle of the line; on an elbow
 * line it keeps the pill off the bends, where Pele puts it.
 */
export function lineMiddle(line: FlowLine): FlowPoint {
  const points = drawnPoints(line);
  let best = { at: points[0]!, length: -1 };
  for (const [i, point] of points.slice(1).entries()) {
    const from = points[i]!;
    const length = Math.hypot(point.x - from.x, point.y - from.y);
    if (length > best.length) best = { at: { x: (from.x + point.x) / 2, y: (from.y + point.y) / 2 }, length };
  }
  return best.at;
}

/** A line's path; with an arrowhead it ends LINE_TUCK before the tip, inside the arrowhead. */
function linePath(line: FlowLine): string {
  const points = drawnPoints(line);
  if (line.arrow && points.length > 1) {
    const tip = points.at(-1)!;
    points[points.length - 1] = along(tip, direction(tip, points.at(-2)!), LINE_TUCK);
  }
  return points.map((point, i) => `${i === 0 ? "M" : "L"}${round(point.x)},${round(point.y)}`).join("");
}

/** The turn of an arrowhead that points along the last segment of its line, in degrees from pointing right. */
function arrowTurn(points: readonly FlowPoint[]): number {
  const u = direction(points.at(-2)!, points.at(-1)!);
  return round((Math.atan2(u.y, u.x) * 180) / Math.PI);
}

const element = (tagName: string, properties: Element["properties"], children: ElementContent[] = []): Element => ({ type: "element", tagName, properties, children });

/**
 * The attribute of a box that holds its text in a drawn diagram: the box fit
 * check (src/fixed-pages.ts measureBoxFit) fails the build when a text runs
 * past it.
 */
export const FIT_BOX_ATTRIBUTE = "data-fit-box";

/** The attribute that marks a flow diagram and names who placed it (FlowDiagram.layout). */
export const FLOW_LAYOUT_ATTRIBUTE = "data-flow-layout";

/** D129: the attribute of a flow diagram that holds the source line of its flow field, for the diagram height check (src/fixed-pages.ts measureDiagramHeight). */
export const FLOW_LINE_ATTRIBUTE = "data-flow-line";

/** The smallest type role size, as CSS: the smallest size node text may shrink to (D66, D129). */
// Plain concatenation: lizard (scripts/crap.ts) loses its place at a template nested in a template.
const SMALLEST_TYPE_SIZE =
  "min(" +
  Object.entries(ROLES)
    .filter(([, kind]) => kind === "type")
    .map(([role]) => "var(--" + role + "-size)")
    .join(", ") +
  ")";

function textElement(text: FlowText, diagram: FlowDiagram): Element {
  if (text.kind === "node") {
    const { box, kind, lines } = text.node;
    const look = FLOW_LOOK.node[kind];
    const style = `left: ${percent(box.x, diagram.width)}; top: ${percent(box.y, diagram.height)}; width: ${percent(box.width, diagram.width)}; height: ${percent(box.height, diagram.height)}; background: var(--${look.fill}); color: var(--${look.text});`;
    return element("p", { className: ["flow-node"], style, dataFlowKind: kind, dataFitBox: "" }, lines.map((line) => element("span", {}, [{ type: "text", value: line }])));
  }
  const centre = lineMiddle(diagram.lines[text.label.line]!);
  const style = `left: ${percent(centre.x, diagram.width)}; top: ${percent(centre.y, diagram.height)}; background: var(--${FLOW_LOOK.label.fill}); color: var(--${FLOW_LOOK.label.text});`;
  return element("p", { className: ["flow-label"], style }, [{ type: "text", value: text.label.text }]);
}

/**
 * Draws a flow diagram as one HTML element: the lines in one SVG drawn by
 * folio (never Pele's drawing), then each text in reading order (flowTexts)
 * at its place, as a percentage of the diagram, so the drawing scales as one.
 * flowLine is the source line of the flow field (D129), when it is known.
 */
export function renderFlowHtml(diagram: FlowDiagram, className: string, flowLine?: number): Element {
  const lines = element("svg", { className: ["flow-lines"], viewBox: `0 0 ${diagram.width} ${diagram.height}`, preserveAspectRatio: "none", ariaHidden: "true" }, diagram.lines.map((line) => element("path", { d: linePath(line) })));
  // The arrowheads are boxes on the stage, not SVG: their size is in px of the line weight role, which the SVG's units cannot hold.
  const arrows = diagram.lines.filter((line) => line.arrow && line.points.length > 1).map((line) => {
    const tip = line.points.at(-1)!;
    return element("span", { className: ["flow-arrow"], ariaHidden: "true", style: `left: ${percent(tip.x, diagram.width)}; top: ${percent(tip.y, diagram.height)}; --flow-arrow-turn: ${arrowTurn(line.points)}deg;` });
  });
  const role = FLOW_LOOK.nodeRole;
  const stage = element("div", { className: ["flow-stage"] }, [lines, ...arrows, ...flowTexts(diagram).map((text) => textElement(text, diagram))]);
  const style = `--flow-width: ${diagram.width}; --flow-height: ${diagram.height}; --flow-text-units: ${diagram.textUnits}; --flow-line: var(--${FLOW_LOOK.line}); --flow-text-role-size: var(--${role}-size); --flow-text-role-family: var(--${role}-family); --flow-text-role-weight: var(--${role}-weight); --flow-text-role-tracking: var(--${role}-tracking); --flow-text-role-line-height: var(--${role}-line-height); --flow-text-min-size: ${SMALLEST_TYPE_SIZE};`;
  // dataFlowLayout is FLOW_LAYOUT_ATTRIBUTE and dataFlowLine is FLOW_LINE_ATTRIBUTE.
  const root = element("div", { className: ["flow-diagram", className], style, dataFlowLayout: diagram.layout, ...(flowLine === undefined ? {} : { dataFlowLine: flowLine }) }, [stage]);
  // dataDiagram is DIAGRAM_ATTRIBUTE (src/diagram.ts): the diagram text and fit checks (src/fixed-pages.ts) read it.
  return { ...root, properties: { ...root.properties, dataDiagram: "" } };
}
