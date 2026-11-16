import { DOMParser, type Element } from "@xmldom/xmldom";
import { parse, PeleError, render, type FlowchartModel } from "pele";
import { FolioError } from "./errors";
import { placeQuestionChain } from "./flow-columns";
import type { FlowDiagram, FlowLabel, FlowLine, FlowNode, FlowNodeKind, FlowPoint } from "./flow-diagram";

// Ticket #34 (D37, D66, D67): Pele places a flow diagram; folio draws it.
// This file is the boundary with Pele. Pele's public API gives a parsed model
// (nodes, lines, line labels, no places) and an SVG drawing; it gives no
// layout data. So the places are read from the SVG, and only the places:
// the node boxes, the line paths and the label boxes. No paint, no shape and
// no text styling of Pele's drawing reaches an output. The SVG structure is
// not a documented Pele contract (spike/pptx/NOTE.md finding 26), so the
// version is pinned exactly in package.json and every element and attribute
// read here is checked: when a Pele release changes them, the build fails
// with PeleShapeError instead of drawing a wrong diagram.

/** The Pele version folio reads (pinned exactly in package.json). Printed in the shape error. */
export const PELE_VERSION = "1.13.0";

/**
 * D37: `end` is reserved in Mermaid flowchart syntax (it closes a subgraph),
 * so a node named end cannot be written.
 */
const RESERVED_NAME = "end";

/** Pele's result no longer has the form the placement step reads. */
export class PeleShapeError extends FolioError {
  constructor(detail: string) {
    super(`Pele's result no longer has the form folio reads (folio reads pele ${PELE_VERSION}): ${detail}`);
  }
}

/** A fault in the flow source, at a line of it (1-based) when Pele or folio can name one. */
export type FlowSourceProblem = { readonly line: number | undefined; readonly reason: string };

/**
 * A placed flow source: diagram holds Pele's places, the drawing in a slide
 * region (D90); pageDiagram is the drawing on a page, folio's column grid for
 * a question chain (D89), else the same as diagram. Both hold the same texts
 * in the same order.
 */
export type Placement = { readonly ok: true; readonly diagram: FlowDiagram; readonly pageDiagram: FlowDiagram } | { readonly ok: false; readonly problem: FlowSourceProblem };

/**
 * The size Pele lays node text out at, in its units. Every drawing scales the
 * diagram to its region, so only the share of text in the layout matters:
 * Pele's gaps and paddings are fixed units, so a larger size gives the text a
 * larger share. 24 is the print size of the heading role in px (DESIGN.md:
 * node text is heading), the share the approved prototype shows.
 */
const PELE_TEXT_UNITS = 24;

/** No margin around the drawing: the nodes touch the diagram's edges, so the drawing fills its region (D66). */
const NO_PADDING = 0;

// Pele's id prefix (D37: one per diagram). folio draws its own markup and
// writes no Pele id, so the prefix only keeps Pele's own ids apart.
let diagramCount = 0;

/**
 * Places a flow source with Pele and returns folio's diagram data, or the
 * fault in the source. Throws PeleShapeError when Pele's result does not have
 * the form read here.
 */
export function placeFlow(source: string): Placement {
  let model;
  try {
    model = parse(source);
  } catch (error) {
    if (!(error instanceof PeleError)) throw error;
    return { ok: false, problem: parseProblem(error) };
  }
  if (model.type !== "flowchart") return { ok: false, problem: { line: 1, reason: `the flow source must be a flowchart ("flowchart LR" or "flowchart TD" on its first line); Pele reads it as ${model.mermaidType}` } };
  const unsupported = unsupportedSource(model, source);
  if (unsupported !== undefined) return { ok: false, problem: unsupported };
  diagramCount += 1;
  const svg = render(model, { idPrefix: `folio-flow-${diagramCount}-`, fontSize: PELE_TEXT_UNITS, padding: NO_PADDING }).svg;
  const placed = readPlacement(model, svg, source);
  // D89: on a page a question chain takes folio's column grid; any other tree, and every tree in a slide region (D90), keeps Pele's places (D66).
  return placed.ok ? { ...placed, pageDiagram: pageDiagramOf(placed.diagram) } : placed;
}

const pageDiagramOf = (diagram: FlowDiagram) => placeQuestionChain(diagram) ?? diagram;

/** The fault in a flow source that Pele cannot parse. */
function parseProblem(error: PeleError): { line: number | undefined; reason: string } {
  const line = error.line > 0 ? error.line : undefined;
  // Pele itself refuses a node named end (Mermaid's reserved word; End and END are names).
  if (error.message.includes(`got '${RESERVED_NAME}'`)) return { line, reason: `"${RESERVED_NAME}" is a reserved word in a flow source and cannot name a node (D37); use another name, such as "done"` };
  return { line, reason: `Pele cannot read the flow source: ${peleReason(error)}` };
}

/** Pele's message without its own line header and snippet: the last line says what it expected. */
function peleReason(error: PeleError): string {
  // Pele's message: "Parse error on line N:", the source line, a caret line, then what it expected.
  const lines = error.message.split("\n").map((line) => line.trim());
  const caret = lines.findIndex((line) => /^-*\^$/.test(line));
  const detail = (caret < 0 ? lines : lines.slice(caret + 1)).filter((line) => line !== "" && !/^Parse error on line \d+:?$/.test(line)).join(" ");
  // Not a template inside the template: lizard (scripts/crap.ts) loses its place on one.
  const column = error.column > 0 ? ` (column ${error.column})` : "";
  return `${detail || error.message}${column}`;
}

/** The first source line that matches a pattern, 1-based. */
function lineMatching(source: string, pattern: RegExp): number | undefined {
  const index = source.split("\n").findIndex((line) => pattern.test(line));
  return index < 0 ? undefined : index + 1;
}

/**
 * What Pele reads but a decision tree cannot draw (D17: each fails at its
 * line, never as a change in Pele's result): a subgraph (its title would be
 * lost), a click (a page cannot follow it), a flow with no node or no line,
 * a line type folio does not draw (D100), and a tree with more or fewer
 * than one start.
 */
function unsupportedSource(model: FlowchartModel, source: string): FlowSourceProblem | undefined {
  const subgraph = model.subgraphs[0];
  if (subgraph !== undefined) return { line: lineMatching(source, /^\s*subgraph\b/), reason: `a subgraph ("${subgraph.id}") is not drawn in a decision tree, and its title would be lost; remove the subgraph lines and join its nodes to the tree` };
  const click = lineMatching(source, /^\s*click\s/);
  if (click !== undefined) return { line: click, reason: `"click" is not supported in a decision tree: a page and a slide cannot follow it; remove the line` };
  const header = lineMatching(source, /^\s*(flowchart|graph)\b/);
  if (model.nodes.size === 0) return { line: header, reason: "the flow source holds no node; add the lines of the tree under this line" };
  if (model.edges.length === 0) return { line: header, reason: "a decision tree needs at least one line between two nodes, such as a(Question?) -->|Yes| b[Step]" };
  const undrawn = model.edges.find((edge) => !isDrawnLine(edge));
  if (undrawn !== undefined) {
    const fix = undrawn.type === OPEN_LINE ? "---" : "-->";
    return { line: edgeLine(source, undrawn), reason: `the line from "${undrawn.start}" to "${undrawn.end}" ${undrawnLook(undrawn)}; ${DRAWN_LINES}; write ${undrawn.start} ${fix} ${undrawn.end}` };
  }
  const hasLineIn = new Set(model.edges.map((edge) => edge.end));
  const starts = [...model.nodes.keys()].filter((id) => !hasLineIn.has(id));
  if (starts.length === 0) return { line: header, reason: "every node has a line in, so the tree has no start; a decision tree starts at one node with no line in" };
  if (starts.length > 1) return { line: nodeLine(source, starts[1]!), reason: `a decision tree has one start, the first node with no line in ("${starts[0]}"); node "${starts[1]}" has no line in too; give it a line in or remove it` };
  return undefined;
}

type FlowEdge = FlowchartModel["edges"][number];

// D100: an allow list of the line types folio draws. Pele names a line by its
// end marks (type) and its stroke; folio draws a plain solid line, with an
// arrow at its end or with none, so every other type or stroke would be drawn
// wrong (an arrow turned back, a mark lost, a dash or a weight dropped).
const ARROW_LINE = "arrow_point";
const OPEN_LINE = "arrow_open";
const PLAIN_STROKE = "normal";
const DRAWN_LINES = 'folio draws only "-->" (a line with an arrow) and "---" (a line with no arrow) in a decision tree (D100)';

const isDrawnLine = (edge: FlowEdge): boolean => (edge.type === ARROW_LINE || edge.type === OPEN_LINE) && edge.stroke === PLAIN_STROKE;

/** What a line that folio does not draw looks like, in the words of the error. */
function undrawnLook(edge: FlowEdge): string {
  const type = edge.type ?? "";
  const both = type.startsWith("double_");
  if (type.endsWith("_cross")) return both ? "has a cross at both ends" : "ends in a cross";
  if (type.endsWith("_circle")) return both ? "has a circle at both ends" : "ends in a circle";
  if (both) return "has an arrow at both ends";
  if (edge.stroke === "dotted") return "is dotted";
  if (edge.stroke === "thick") return "is thick";
  if (edge.stroke === "invisible") return "is invisible";
  return `has a line type that Pele names "${type}" with a "${edge.stroke ?? ""}" stroke`;
}

/**
 * The source line that writes an edge, 1-based. Pele's model gives no line
 * per edge, so each source line is read alone, and the first one that holds
 * the same edge is it. A line that does not read alone (a header, a subgraph
 * end) holds no edge. Else the line of its start node.
 */
function edgeLine(source: string, edge: FlowEdge): number | undefined {
  const index = source.split("\n").findIndex((line) => {
    try {
      const alone = parse(`flowchart TD\n${line}`);
      return alone.type === "flowchart" && alone.edges.some((e) => e.start === edge.start && e.end === edge.end && e.type === edge.type && e.stroke === edge.stroke);
    } catch (error) {
      if (error instanceof PeleError) return false;
      throw error;
    }
  });
  return index < 0 ? nodeLine(source, edge.start) : index + 1;
}

const elements = (parent: Element): Element[] => Array.from(parent.childNodes).filter((child): child is Element => child.nodeType === 1);
const classes = (element: Element): string[] => (element.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);
const where = (element: Element): string => `<${element.tagName}${element.getAttribute("class") ? ` class="${element.getAttribute("class")}"` : ""}${element.getAttribute("data-id") ? ` data-id="${element.getAttribute("data-id")}"` : ""}>`;

function number(element: Element, attribute: string): number {
  const value = Number(element.getAttribute(attribute) ?? Number.NaN);
  if (!Number.isFinite(value)) throw new PeleShapeError(`${where(element)} has no number in its "${attribute}" attribute`);
  return value;
}

function child(parent: Element, test: (element: Element) => boolean, what: string): Element {
  const found = elements(parent).find(test);
  if (found === undefined) throw new PeleShapeError(`${where(parent)} holds no ${what}`);
  return found;
}

const layer = (root: Element, name: string): Element => child(root, (e) => e.tagName === "g" && classes(e).includes(name), `<g class="${name}">`);
const groups = (parent: Element, name: string): Element[] => elements(parent).filter((e) => e.tagName === "g" && classes(e).includes(name));

/** The text lines of a Pele text: one per tspan when Pele wrapped it, else the text itself. */
function textLines(text: Element): string[] {
  const spans = elements(text).filter((e) => e.tagName === "tspan");
  const lines = (spans.length > 0 ? spans : [text]).map((e) => (e.textContent ?? "").trim());
  if (lines.some((line) => line === "")) throw new PeleShapeError(`${where(text)} holds an empty text line`);
  return lines;
}

// Path data: absolute M, L, H, V and C, the commands Pele writes for flowchart lines.
const PATH = /^(?:\s*[MLHVC][\s\d.,eE+-]*)+$/;
type Command = { readonly command: string; readonly values: readonly number[] };
function pathCommands(element: Element): Command[] {
  const d = element.getAttribute("d") ?? "";
  if (!d.startsWith("M") || !PATH.test(d)) throw new PeleShapeError(`${where(element)} has path data folio does not read (only absolute M, L, H, V and C): "${d}"`);
  return Array.from(d.matchAll(/([MLHVC])([^MLHVC]*)/g)).map((m) => ({ command: m[1]!, values: (m[2]!.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? []).map(Number) }));
}

/** The tip of Pele's arrowhead: the first point of its filled path. */
function markerTip(element: Element): FlowPoint {
  const tip = /^M\s*(-?\d*\.?\d+)[\s,]+(-?\d*\.?\d+)/.exec(element.getAttribute("d") ?? "");
  if (tip === null) throw new PeleShapeError(`${where(element)} does not start with "M x,y", the arrow tip`);
  return { x: Number(tip[1]), y: Number(tip[2]) };
}

const VALUES_PER_COMMAND: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6 };

/**
 * A Pele line path as orthogonal points (DESIGN.md "Diagram rules": lines are
 * straight and orthogonal). Pele bends a line with a curve; each curve becomes
 * an elbow at its middle: across the flow first, as the flow runs.
 */
function orthogonalPoints(element: Element, across: boolean): FlowPoint[] {
  const points: FlowPoint[] = [];
  for (const { command, values } of pathCommands(element)) {
    if (values.length !== VALUES_PER_COMMAND[command]) throw new PeleShapeError(`${where(element)}: path command ${command} has ${values.length} values, not ${VALUES_PER_COMMAND[command]}`);
    const last = points.at(-1);
    if (command === "M") {
      if (last !== undefined) throw new PeleShapeError(`${where(element)} has more than one path`);
      points.push({ x: values[0]!, y: values[1]! });
      continue;
    }
    if (last === undefined) throw new PeleShapeError(`${where(element)}: its path does not start with M`);
    const to = command === "H" ? { x: values[0]!, y: last.y } : command === "V" ? { x: last.x, y: values[0]! } : command === "L" ? { x: values[0]!, y: values[1]! } : { x: values[4]!, y: values[5]! };
    if (to.x !== last.x && to.y !== last.y) {
      // across: the flow runs left to right, so the elbow is horizontal, vertical, horizontal.
      const middle = across ? (last.x + to.x) / 2 : (last.y + to.y) / 2;
      points.push(across ? { x: middle, y: last.y } : { x: last.x, y: middle }, across ? { x: middle, y: to.y } : { x: to.x, y: middle });
    }
    points.push(to);
  }
  if (points.length < 2) throw new PeleShapeError(`${where(element)} has no line segment`);
  return points;
}

/** Drops a point that lies on the straight line between its neighbours, and a repeated point. */
function simplify(points: readonly FlowPoint[]): FlowPoint[] {
  const out: FlowPoint[] = [];
  for (const point of points) {
    const prev = out.at(-1);
    if (prev !== undefined && prev.x === point.x && prev.y === point.y) continue;
    const before = out.at(-2);
    if (prev !== undefined && before !== undefined && ((before.x === prev.x && prev.x === point.x) || (before.y === prev.y && prev.y === point.y))) out[out.length - 1] = point;
    else out.push(point);
  }
  return out;
}

/** The node kind (src/flow-diagram.ts) from the lines: the first node with no line in is the start. */
function nodeKinds(ids: readonly string[], model: FlowchartModel): Map<string, FlowNodeKind> {
  const into = new Map(ids.map((id) => [id, 0]));
  const out = new Map(ids.map((id) => [id, 0]));
  for (const edge of model.edges) {
    into.set(edge.end, (into.get(edge.end) ?? 0) + 1);
    out.set(edge.start, (out.get(edge.start) ?? 0) + 1);
  }
  const start = ids.find((id) => into.get(id) === 0);
  return new Map(ids.map((id) => [id, id === start ? "start" : out.get(id) === 0 ? "outcome" : (out.get(id) ?? 0) > 1 ? "question" : "step"]));
}

/**
 * Reads folio's diagram data from Pele's model and its SVG: the node boxes,
 * the lines and the line labels. The nodes keep the source order (src/flow-diagram.ts
 * flowTexts gives the reading order). Exported for the shape check test, which feeds
 * it an SVG that no Pele release writes (see tests/flow-placement.test.ts).
 */
export function readPlacement(model: FlowchartModel, svg: string, source: string): { readonly ok: true; readonly diagram: FlowDiagram } | { readonly ok: false; readonly problem: FlowSourceProblem } {
  const root = parseSvg(svg);
  const box = (root.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  if (box.length !== 4 || box.some((v) => !Number.isFinite(v)) || box[0] !== 0 || box[1] !== 0 || !(box[2]! > 0) || !(box[3]! > 0)) throw new PeleShapeError(`the root <svg> has no viewBox "0 0 width height" (found "${root.getAttribute("viewBox") ?? ""}")`);
  const textUnits = Number(/(?:^|;)\s*font:\s*([\d.]+)px/.exec(root.getAttribute("style") ?? "")?.[1]);
  if (!(textUnits > 0)) throw new PeleShapeError(`the root <svg> style has no "font: <size>px"`);

  const nodes: FlowNode[] = [];
  const kinds = nodeKinds([...model.nodes.keys()], model);
  for (const group of groups(layer(root, "pele-nodes"), "pele-node")) {
    const id = group.getAttribute("data-id") ?? "";
    const kind = kinds.get(id);
    if (kind === undefined) throw new PeleShapeError(`${where(group)} names no node of the flow source`);
    const shape = elements(group).find((e) => e.tagName === "rect");
    if (shape === undefined) return { ok: false, problem: { line: nodeLine(source, id), reason: `node "${id}" has a shape that folio does not draw; write it as ${id}(text) or ${id}[text] (D37: rounded nodes, no diamonds)` } };
    const translate = /^translate\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)$/.exec(group.getAttribute("transform") ?? "");
    if (translate === null) throw new PeleShapeError(`${where(group)} has no transform "translate(x,y)"`);
    const x = Number(translate[1]) + number(shape, "x");
    const y = Number(translate[2]) + number(shape, "y");
    const text = child(group, (e) => e.tagName === "text" && classes(e).includes("pele-label"), `<text class="pele-label">`);
    nodes.push({ id, kind, box: { x, y, width: number(shape, "width"), height: number(shape, "height") }, lines: textLines(text) });
  }
  if (nodes.length !== model.nodes.size) throw new PeleShapeError(`the SVG has ${nodes.length} nodes, the flow source ${model.nodes.size}`);

  const across = model.direction === undefined || /^(LR|RL)$/.test(model.direction);
  const paths = new Map(groups(layer(root, "pele-edges"), "pele-edge").map((group) => [group.getAttribute("data-id") ?? "", group]));
  // Pele writes the label layer only when a line has a label.
  const labelLayer = model.edges.some((edge) => edge.text.trim() !== "") ? layer(root, "pele-edge-labels") : undefined;
  const labelGroups = new Map((labelLayer === undefined ? [] : groups(labelLayer, "pele-edge-label")).map((group) => [group.getAttribute("data-id") ?? "", group]));
  const lines: FlowLine[] = [];
  const labels: FlowLabel[] = [];
  model.edges.forEach((edge, i) => {
    const group = paths.get(edge.id ?? "");
    if (group === undefined) throw new PeleShapeError(`no <g class="pele-edge" data-id="${edge.id ?? ""}"> for the line from "${edge.start}" to "${edge.end}"`);
    const body = child(group, (e) => e.tagName === "path" && !classes(e).includes("pele-marker"), "line <path>");
    const points = orthogonalPoints(body, across);
    // Pele stops the line short of its node and draws its own arrowhead; the
    // first point of that arrowhead is the tip, where folio's line ends.
    const marker = elements(group).find((e) => e.tagName === "path" && classes(e).includes("pele-marker"));
    if (marker !== undefined) {
      points.push(markerTip(marker));
    }
    lines.push({ from: edge.start, to: edge.end, arrow: marker !== undefined, points: simplify(points) });
    if (edge.text.trim() === "") return;
    const labelGroup = labelGroups.get(edge.id ?? "");
    if (labelGroup === undefined) throw new PeleShapeError(`no <g class="pele-edge-label" data-id="${edge.id ?? ""}"> for the label "${edge.text}"`);
    const rect = child(labelGroup, (e) => e.tagName === "rect", "label <rect>");
    const text = child(labelGroup, (e) => e.tagName === "text", "label <text>");
    labels.push({ line: i, width: oneLineWidth(number(rect, "width"), textLines(text)), text: textLines(text).join(" ") });
  });
  const labelUnits = labelLayer === undefined ? textUnits : number(labelLayer, "font-size");
  return { ok: true, diagram: { layout: "pele", width: box[2]!, height: box[3]!, textUnits, labelUnits, nodes, lines, labels } };
}

/**
 * The width of a label's text on one line, as folio draws it (a pill never
 * wraps): Pele's label width, scaled up by characters when Pele wrapped the
 * text over more lines.
 */
function oneLineWidth(placedWidth: number, lines: readonly string[]): number {
  const longest = Math.max(1, ...lines.map((line) => line.length));
  return (placedWidth * lines.join(" ").length) / longest;
}

function parseSvg(svg: string): Element {
  const errors: string[] = [];
  const doc = new DOMParser({ onError: (level, message) => { if (level !== "warning") errors.push(message); } }).parseFromString(svg, "image/svg+xml");
  const root = doc.documentElement;
  if (errors.length > 0 || root === null || root.tagName !== "svg") throw new PeleShapeError(`the result is not one <svg> element${errors.length > 0 ? `: ${errors[0]}` : ""}`);
  return root;
}

/** The first source line that names the node, for a problem with it. */
function nodeLine(source: string, id: string): number | undefined {
  const index = source.split("\n").findIndex((line) => new RegExp(`(^|[^\\w-])${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\w-])`).test(line));
  return index < 0 ? undefined : index + 1;
}
