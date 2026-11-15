import type { FlowBox, FlowDiagram, FlowLine, FlowNode, FlowPoint } from "./flow-diagram";

// D89 (#34): a question chain is placed by folio in the column grid of
// styles/gulf/DESIGN.md "Diagram rules", not where Pele put it. All lengths
// are in the diagram's units: Pele lays node text out at the heading role's
// print size in px (src/flow-placement.ts), so one unit is one px of the
// approved page.

/** Column parts: question column, line gap, outcome column. */
const QUESTION_PARTS = 1.25;
const GAP_PARTS = 0.5;
const OUTCOME_PARTS = 1;
/** The line gap is never narrower than this. */
const MIN_GAP = 96;
/** The vertical room between two rows: a down line, its label pill and its arrowhead. */
const ROW_GAP = 64;
/**
 * Room on each side of a label pill on a side line. The gap is at least the
 * pill's width as Pele placed it plus this room on each side: Pele sets label
 * text at labelUnits, at least the size folio draws it at, so the pill fits.
 */
const LABEL_ROOM = 24;
/** A down line leaves its node this far from the node's left edge, or at the centre of a node narrower than twice this. */
const DOWN_LINE_INSET = 36;
/**
 * Room added to Pele's node width: folio sets chain node text from the left
 * with the card padding (FLOW_DIAGRAM_CSS), wider than Pele's own padding.
 */
const PADDING_ROOM = 16;

/** The spine (down the left column, in order) and the side outcome of each spine node that has one. */
type Chain = { readonly spine: readonly FlowNode[]; readonly side: ReadonlyMap<string, FlowNode> };

/**
 * The chain of a diagram, or undefined when it is not one. A question chain
 * starts at the start node and runs down a spine: each question has two lines
 * out, one to an outcome with no other line in (its side outcome, to the
 * right) and one that continues the spine; a step continues it; the spine ends
 * at an outcome. When both lines of a question go to such outcomes, the side
 * one has the label of the side line before it, else it is the question's
 * first line. Every node is on the spine or a side, and at least one question
 * has a side.
 */
export function questionChain(diagram: FlowDiagram): Chain | undefined {
  const into = (id: string) => diagram.lines.filter((line) => line.to === id).length;
  const labelOf = (line: FlowLine) => diagram.labels.find((label) => diagram.lines[label.line] === line)?.text;
  const byId = new Map(diagram.nodes.map((node) => [node.id, node]));
  const isSideOutcome = (line: FlowLine) => byId.get(line.to)?.kind === "outcome" && into(line.to) === 1;
  const spine: FlowNode[] = [];
  const side = new Map<string, FlowNode>();
  let sideLabel: string | undefined;
  let node = diagram.nodes.find((n) => n.kind === "start");
  while (node !== undefined) {
    if (spine.includes(node) || into(node.id) > 1) return undefined;
    spine.push(node);
    const out = diagram.lines.filter((line) => line.from === node!.id);
    if (out.length === 0) break;
    if (out.length === 1) {
      node = byId.get(out[0]!.to);
      continue;
    }
    if (out.length !== 2) return undefined;
    const candidates = out.filter(isSideOutcome);
    if (candidates.length === 0) return undefined;
    const sideLine = candidates.find((line) => sideLabel !== undefined && labelOf(line) === sideLabel) ?? candidates[0]!;
    sideLabel = labelOf(sideLine);
    side.set(node.id, byId.get(sideLine.to)!);
    node = byId.get(out.find((line) => line !== sideLine)!.to);
  }
  if (side.size === 0 || spine.length + side.size !== diagram.nodes.length) return undefined;
  return { spine, side };
}

/**
 * The diagram placed in the column grid when it is a question chain, else
 * undefined. Nodes, lines and labels keep their order, so the reading order
 * and the plain-text copy do not change. The start node keeps its own width
 * at the left of the question column; every other spine node takes the
 * question column, every side outcome the outcome column. Rows share the
 * height equally and each node is centred in its row.
 */
export function placeQuestionChain(diagram: FlowDiagram): FlowDiagram | undefined {
  const chain = questionChain(diagram);
  if (chain === undefined) return undefined;
  const need = (node: FlowNode) => node.box.width + PADDING_ROOM;
  const part = Math.max(...chain.spine.map((node) => need(node) / QUESTION_PARTS), ...[...chain.side.values()].map((node) => need(node) / OUTCOME_PARTS));
  const questionWidth = QUESTION_PARTS * part;
  const sideLines = new Set(diagram.lines.flatMap((line, i) => (chain.side.get(line.from)?.id === line.to ? [i] : [])));
  const widestSideLabel = Math.max(0, ...diagram.labels.filter((label) => sideLines.has(label.line)).map((label) => label.width));
  const gap = Math.max(GAP_PARTS * part, MIN_GAP, widestSideLabel + 2 * LABEL_ROOM);
  const outcomeX = questionWidth + gap;
  const width = outcomeX + OUTCOME_PARTS * part;
  const nodeHeight = Math.max(...diagram.nodes.map((node) => node.box.height));
  const row = nodeHeight + ROW_GAP;
  const height = chain.spine.length * row - ROW_GAP;
  const boxes = new Map<string, FlowBox>();
  for (const [i, node] of chain.spine.entries()) {
    const middle = i * row + nodeHeight / 2;
    const w = node.kind === "start" ? Math.min(need(node), questionWidth) : questionWidth;
    boxes.set(node.id, { x: 0, y: middle - node.box.height / 2, width: w, height: node.box.height });
    const outcome = chain.side.get(node.id);
    if (outcome !== undefined) boxes.set(outcome.id, { x: outcomeX, y: middle - outcome.box.height / 2, width: OUTCOME_PARTS * part, height: outcome.box.height });
  }
  const nodes = diagram.nodes.map((node) => ({ ...node, box: boxes.get(node.id)! }));
  const lines = diagram.lines.map((line): FlowLine => ({ ...line, points: linePoints(boxes.get(line.from)!, boxes.get(line.to)!) }));
  const labels = diagram.labels.map((label) => {
    const [a, b] = lines[label.line]!.points as [FlowPoint, FlowPoint];
    return { ...label, centre: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  });
  return { ...diagram, layout: "columns", width, height, nodes, lines, labels };
}

/** A straight line between two boxes: down from the source's bottom, or across to a box on the same row. */
function linePoints(from: FlowBox, to: FlowBox): FlowPoint[] {
  if (to.x > from.x) {
    const y = from.y + from.height / 2;
    return [{ x: from.x + from.width, y }, { x: to.x, y }];
  }
  const x = from.x + Math.min(DOWN_LINE_INSET, from.width / 2);
  return [{ x, y: from.y + from.height }, { x, y: to.y }];
}
