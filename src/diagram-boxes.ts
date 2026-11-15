import type { GridDiagram } from "./diagram";
import type { FlowDiagram, FlowPoint } from "./flow-diagram";
import type { GridBox } from "./slide-layouts";

// #44, D11, D66: the places of a diagram's shapes in its slide region, in
// grid units (stage pixels), from the diagram data and the style's lengths
// only. They follow the HTML drawing's rules (src/diagram.ts GRID_DIAGRAM_CSS,
// src/flow-diagram.ts FLOW_DIAGRAM_CSS), so the PowerPoint shapes sit where
// Chrome draws the HTML ones; nothing here reads Chrome.

/** The lengths a timeline is laid out with, in grid units, and the line height of its node text role as a ratio of the text size. */
export type GridDiagramMetrics = {
  /** The card's padding: space-6. */
  readonly padding: number;
  /** The gap between rows: space-3. */
  readonly rowGap: number;
  /** The room above and under a pill's text: space-4. */
  readonly pillPadding: number;
  /** The room above a note: space-1. */
  readonly noteGap: number;
  /** The label role's size and line height: head-row labels and notes are in it. */
  readonly labelSize: number;
  readonly labelLine: number;
  /** The node text role's size and its line height ratio. */
  readonly textSize: number;
  readonly textLineHeight: number;
};

/** The floor of a pill's text size, as a share of the label role (src/diagram.ts TOO_SMALL_TEXT_SHARE). */
const TOO_SMALL_TEXT_SHARE = 0.5;

export type GridDiagramBoxes = {
  readonly card: GridBox;
  readonly labels: readonly GridBox[];
  /** Per node: its box from its first column to the card's inner edge, its pill, and one box per note. */
  readonly nodes: readonly { readonly node: GridBox; readonly pill: GridBox; readonly notes: readonly GridBox[] }[];
  /** The size of every pill's text: the role size, or smaller when the region is too short (D66). */
  readonly textSize: number;
  /** The inner edges of the card, where a node text placed outside its pill must stay. */
  readonly inner: GridBox;
};

/**
 * A grid diagram in a deck region (src/diagram.ts): the card fills the
 * region; head rows are one label line high; the body rows share the rest
 * equally after their content (a pill and its notes), and each node sits in
 * the middle of its row; the columns are equal. The pill's text shrinks when
 * the region is too short for every pill, as REGION_PILL_HEIGHT says.
 */
export function gridDiagramBoxes(diagram: GridDiagram, region: GridBox, m: GridDiagramMetrics): GridDiagramBoxes {
  const inner: GridBox = { x: region.x + m.padding, y: region.y + m.padding, width: region.width - 2 * m.padding, height: region.height - 2 * m.padding };
  const columnWidth = inner.width / diagram.columns;
  const bodyRows = diagram.rows - diagram.headRows;
  const noteHeight = m.labelLine + m.noteGap;
  const noteLines = diagram.nodes.reduce((lines, node) => lines + node.notes.length, 0);
  const fixed = diagram.headRows * m.labelLine + (diagram.rows - 1) * m.rowGap;
  const regionPill = (inner.height - fixed - noteLines * noteHeight) / bodyRows;
  const textSize = Math.max(m.labelSize * TOO_SMALL_TEXT_SHARE, Math.min(m.textSize, (regionPill - 2 * m.pillPadding) / m.textLineHeight));
  const pillHeight = textSize * m.textLineHeight + 2 * m.pillPadding;
  // The content of each body row, by row number; a grid stretches its auto rows equally into the free height.
  const content = new Map<number, number>();
  for (const node of diagram.nodes) content.set(node.cell.row, Math.max(content.get(node.cell.row) ?? 0, pillHeight + node.notes.length * noteHeight));
  const rowContent = (row: number) => content.get(row) ?? 0;
  const bodyRowNumbers = Array.from({ length: bodyRows }, (_, i) => diagram.headRows + i + 1);
  const free = Math.max(0, inner.height - fixed - bodyRowNumbers.reduce((sum, row) => sum + rowContent(row), 0));
  const rowTop = new Map<number, number>();
  let y = inner.y + diagram.headRows * (m.labelLine + m.rowGap);
  for (const row of bodyRowNumbers) {
    rowTop.set(row, y);
    y += rowContent(row) + free / bodyRows + m.rowGap;
  }
  const columnX = (column: number) => inner.x + (column - 1) * columnWidth;
  const labels = diagram.labels.map((label): GridBox => ({ x: columnX(label.cell.column), y: inner.y + (label.cell.row - 1) * (m.labelLine + m.rowGap), width: label.cell.columnSpan * columnWidth, height: m.labelLine }));
  const nodes = diagram.nodes.map((node) => {
    const rowHeight = rowContent(node.cell.row) + free / bodyRows;
    const height = pillHeight + node.notes.length * noteHeight;
    const top = rowTop.get(node.cell.row)! + (rowHeight - height) / 2;
    const x = columnX(node.cell.column);
    const box: GridBox = { x, y: top, width: inner.x + inner.width - x, height };
    const pill: GridBox = { x, y: top, width: node.cell.columnSpan * columnWidth, height: pillHeight };
    const notes = node.notes.map((_, i): GridBox => ({ x, y: top + pillHeight + m.noteGap + i * noteHeight, width: box.width, height: m.labelLine }));
    return { node: box, pill, notes };
  });
  return { card: region, labels, nodes, textSize, inner };
}

/**
 * A flow diagram in a deck region (src/flow-diagram.ts): one diagram unit is
 * the smaller of the region's width and height over the diagram's, so the
 * stage touches two sides of the region; it sits in the middle of the
 * region. Returns the stage and a map from diagram units to grid units.
 */
export function flowStage(diagram: FlowDiagram, region: GridBox): { readonly stage: GridBox; readonly unit: number; readonly at: (point: FlowPoint) => FlowPoint } {
  const unit = Math.min(region.width / diagram.width, region.height / diagram.height);
  const width = diagram.width * unit;
  const height = diagram.height * unit;
  const stage: GridBox = { x: region.x + (region.width - width) / 2, y: region.y + (region.height - height) / 2, width, height };
  return { stage, unit, at: (point) => ({ x: stage.x + point.x * unit, y: stage.y + point.y * unit }) };
}
