import type { Element, ElementContent } from "hast";
import type { RoleName } from "./roles";
import type { TypeRoleName } from "./slide-layouts";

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

/** A line label: the index of its line in FlowDiagram.lines, the centre of the label on the line, and its text. */
export type FlowLabel = { readonly line: number; readonly centre: FlowPoint; readonly text: string };

/**
 * A flow diagram (D67) in Pele's units: its size, the size of node text and
 * of label text that Pele placed them for, and its nodes (in source order),
 * lines and labels. A renderer scales all of it by one factor to fill its
 * region (D66), the text included, so every text keeps its place.
 */
export type FlowDiagram = {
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
 * THE RENDERER SEAM (part 2 of #34, the Gulf look): every role a flow diagram
 * is drawn with sits in this table and in FLOW_DIAGRAM_CSS below. The places
 * come from the data and do not change with the look. Part 1 draws a plain,
 * correct diagram: one fill per node kind, as DESIGN.md "Diagram rules" names
 * them; ink lines at the line weight role with a filled arrowhead; labels as
 * chips.
 */
const FLOW_LOOK: {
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

/** The arrowhead in the diagram's units: Pele's own size, 8 long and 6.72 wide. */
const ARROW_LENGTH = 8;
const ARROW_HALF_WIDTH = 3.36;

/**
 * The flow diagram's styling, in roles only (D14). The diagram fills its
 * region in width or in height (D66): one unit of the diagram is
 * --flow-unit, the smaller of the region's width and height over the
 * diagram's, so the drawing touches two sides of the region. On a page it
 * takes the column width, but its node text is never larger than the node
 * text role: a page has no region height, and a small tree drawn to the full
 * column would print its text far larger than any heading. Every text size is its Pele size in units, so the
 * text scales with the diagram; the diagram text check (D66) fails the build
 * when it falls under the smallest type role. The diagram sits on the paper,
 * not in a card (DESIGN.md "Diagram rules").
 */
export const FLOW_DIAGRAM_CSS = `
.flow-diagram { container-type: inline-size; margin: 0 0 var(--space-5); break-inside: avoid; }
[data-region] > .flow-diagram { container-type: size; height: 100%; margin: 0; }
.flow-stage { --flow-unit: min(100cqw / var(--flow-width), var(--flow-text-role-size) / var(--flow-text-units)); position: relative; margin: 0 auto; width: calc(var(--flow-width) * var(--flow-unit)); height: calc(var(--flow-height) * var(--flow-unit)); }
[data-region] > .flow-diagram > .flow-stage { --flow-unit: min(100cqw / var(--flow-width), 100cqh / var(--flow-height)); margin: 0 auto; top: calc((100cqh - var(--flow-height) * var(--flow-unit)) / 2); }
.flow-lines { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
.flow-lines path { fill: none; stroke: var(--flow-line); stroke-width: var(--line-weight); vector-effect: non-scaling-stroke; }
.flow-lines path.flow-arrow { fill: var(--flow-line); stroke: none; }
.flow-node { position: absolute; box-sizing: border-box; display: flex; flex-direction: column; align-items: center; justify-content: center; margin: 0; border-radius: var(--radius-card); font-family: var(--flow-text-role-family); font-weight: var(--flow-text-role-weight); letter-spacing: var(--flow-text-role-tracking); line-height: var(--flow-text-role-line-height); font-size: calc(var(--flow-text-units) * var(--flow-unit)); text-align: center; white-space: nowrap; }
.flow-node span { display: block; }
.flow-label { position: absolute; margin: 0; transform: translate(-50%, -50%); padding: 0 calc(6 * var(--flow-unit)); border-radius: var(--radius-chip); font-family: var(--label-family); font-weight: var(--label-weight); letter-spacing: var(--label-tracking); line-height: var(--label-line-height); font-size: calc(var(--flow-label-units) * var(--flow-unit)); white-space: nowrap; }
`;

const percent = (value: number, of: number) => `${((value / of) * 100).toFixed(4)}%`;
const round = (value: number) => Number(value.toFixed(2));

/** The unit vector of a line's last segment, towards its end. */
function lastDirection(points: readonly FlowPoint[]): FlowPoint {
  const tip = points.at(-1)!;
  const from = points.at(-2)!;
  const length = Math.hypot(tip.x - from.x, tip.y - from.y) || 1;
  return { x: (tip.x - from.x) / length, y: (tip.y - from.y) / length };
}

/** The filled triangle at the end of a line: its tip on the last point, along the last segment. */
function arrowPath(points: readonly FlowPoint[]): string {
  const tip = points.at(-1)!;
  const u = lastDirection(points);
  const bx = tip.x - u.x * ARROW_LENGTH;
  const by = tip.y - u.y * ARROW_LENGTH;
  return `M${round(tip.x)},${round(tip.y)}L${round(bx - u.y * ARROW_HALF_WIDTH)},${round(by + u.x * ARROW_HALF_WIDTH)}L${round(bx + u.y * ARROW_HALF_WIDTH)},${round(by - u.x * ARROW_HALF_WIDTH)}Z`;
}

/** A line's path; with an arrowhead it ends inside the arrowhead, so the line does not run past the tip. */
function linePath(line: FlowLine): string {
  const points = [...line.points];
  if (line.arrow) {
    const tip = points.at(-1)!;
    const u = lastDirection(points);
    points[points.length - 1] = { x: tip.x - (u.x * ARROW_LENGTH) / 2, y: tip.y - (u.y * ARROW_LENGTH) / 2 };
  }
  return points.map((point, i) => `${i === 0 ? "M" : "L"}${round(point.x)},${round(point.y)}`).join("");
}

const element = (tagName: string, properties: Element["properties"], children: ElementContent[] = []): Element => ({ type: "element", tagName, properties, children });

function textElement(text: FlowText, diagram: FlowDiagram): Element {
  if (text.kind === "node") {
    const { box, kind, lines } = text.node;
    const look = FLOW_LOOK.node[kind];
    const style = `left: ${percent(box.x, diagram.width)}; top: ${percent(box.y, diagram.height)}; width: ${percent(box.width, diagram.width)}; height: ${percent(box.height, diagram.height)}; background: var(--${look.fill}); color: var(--${look.text});`;
    return element("p", { className: ["flow-node"], style, dataFlowKind: kind }, lines.map((line) => element("span", {}, [{ type: "text", value: line }])));
  }
  const { centre } = text.label;
  const style = `left: ${percent(centre.x, diagram.width)}; top: ${percent(centre.y, diagram.height)}; background: var(--${FLOW_LOOK.label.fill}); color: var(--${FLOW_LOOK.label.text});`;
  return element("p", { className: ["flow-label"], style }, [{ type: "text", value: text.label.text }]);
}

/**
 * Draws a flow diagram as one HTML element: the lines in one SVG drawn by
 * folio (never Pele's drawing), then each text in reading order (flowTexts)
 * at its place, as a percentage of the diagram, so the drawing scales as one.
 */
export function renderFlowHtml(diagram: FlowDiagram, className: string): Element {
  const lines = element("svg", { className: ["flow-lines"], viewBox: `0 0 ${diagram.width} ${diagram.height}`, preserveAspectRatio: "none", ariaHidden: "true" }, diagram.lines.flatMap((line) => [
    element("path", { d: linePath(line) }),
    ...(line.arrow ? [element("path", { className: ["flow-arrow"], d: arrowPath(line.points) })] : []),
  ]));
  const role = FLOW_LOOK.nodeRole;
  const stage = element("div", { className: ["flow-stage"] }, [lines, ...flowTexts(diagram).map((text) => textElement(text, diagram))]);
  const style = `--flow-width: ${diagram.width}; --flow-height: ${diagram.height}; --flow-text-units: ${diagram.textUnits}; --flow-label-units: ${diagram.labelUnits}; --flow-line: var(--${FLOW_LOOK.line}); --flow-text-role-size: var(--${role}-size); --flow-text-role-family: var(--${role}-family); --flow-text-role-weight: var(--${role}-weight); --flow-text-role-tracking: var(--${role}-tracking); --flow-text-role-line-height: var(--${role}-line-height);`;
  const root = element("div", { className: ["flow-diagram", className], style }, [stage]);
  // dataDiagram is DIAGRAM_ATTRIBUTE (src/diagram.ts): the diagram text and fit checks (src/fixed-pages.ts) read it.
  return { ...root, properties: { ...root.properties, dataDiagram: "" } };
}
