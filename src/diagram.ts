import type { Element, ElementContent } from "hast";
import type { RoleName } from "./roles";
import type { TypeRoleName } from "./slide-layouts";

// D66: folio draws every diagram from diagram data: nodes, lines and labels
// on a grid, each naming the roles it is drawn with. Each renderer (HTML now,
// PowerPoint later, D11) draws from this data and from nothing else, so the
// renderers cannot disagree on what a diagram holds. Ticket #32 (the
// timeline) is the first grid diagram (D67); later diagrams (#33, #34) extend
// the data. The HTML drawing below is plain (D48): it proves the data and
// the checks; the designed look follows styles/gulf/DESIGN.md, "Diagram rules".

/** The colour roles a diagram names. */
export type ColourRole = Extract<RoleName, "paper" | "ink" | "muted" | "card" | "tile" | "panel" | "panel-ink">;

/** A place on the diagram grid: 1-based column and row, and the number of columns it spans. */
export type Cell = { readonly column: number; readonly columnSpan: number; readonly row: number };

/** Text in a diagram: the words, the type role and the colour role they are drawn in. */
export type DiagramText = { readonly text: string; readonly role: TypeRoleName; readonly colour: ColourRole };

/**
 * A node: a shape with a fill and a text, plus notes under the text (D79:
 * a timeline phase's items). The node text scales with its row so that the
 * diagram fills its region (D66); notes do not scale.
 */
export type DiagramNode = { readonly shape: "pill"; readonly cell: Cell; readonly fill: ColourRole; readonly text: DiagramText; readonly notes: readonly DiagramText[] };

/** A label: text on the grid with no shape around it, such as a date on the date grid. */
export type DiagramLabel = { readonly cell: Cell; readonly text: DiagramText };

/**
 * A line along a grid line: the vertical line before column `column` (the
 * last one is columns + 1), from the top of row `fromRow` to the bottom of
 * row `toRow`. Every line is drawn at the line weight role (D66).
 */
export type DiagramLine = { readonly column: number; readonly fromRow: number; readonly toRow: number; readonly colour: ColourRole };

/**
 * A grid diagram (D67). Rows 1 to headRows take the height of their content;
 * the other rows share the rest of the region's height equally (DESIGN.md:
 * "Rows share the height equally").
 */
export type GridDiagram = {
  readonly columns: number;
  readonly rows: number;
  readonly headRows: number;
  readonly lines: readonly DiagramLine[];
  readonly labels: readonly DiagramLabel[];
  readonly nodes: readonly DiagramNode[];
};

/**
 * The text of a diagram in reading order: the labels, then each node's text
 * and notes. The HTML renderer writes its text in this order, and the
 * PowerPoint renderer writes its plain-text copy from it, so the text parity
 * check (T4) holds.
 */
export function diagramTexts(diagram: GridDiagram): DiagramText[] {
  return [...diagram.labels.map((label) => label.text), ...diagram.nodes.flatMap((node) => [node.text, ...node.notes])];
}

/** Marks the root element of every drawn diagram; the diagram text check (D66, src/fixed-pages.ts) reads it. */
export const DIAGRAM_ATTRIBUTE = "data-diagram";

/**
 * The share of a row's height that the node text size may take. A row holds
 * the text line (line height 1.5) and the pill's padding, so the text is at
 * most half the row.
 */
const NODE_TEXT_SHARE = 0.5;

/**
 * The plain HTML drawing of a grid diagram, in roles only (D14). In a deck
 * region the diagram takes the region's whole height (src/deck-render.ts sets
 * --region-height on each region); node text is the body role, or smaller
 * when the rows are too short for it. On a page the diagram takes the column
 * width and the height of its rows. The diagram text check fails the build
 * when the text falls under the smallest type role (D66).
 */
export const DIAGRAM_CSS = `
.diagram { position: relative; display: grid; grid-template-columns: repeat(var(--diagram-columns), minmax(0, 1fr)); grid-template-rows: repeat(var(--diagram-head-rows), auto); grid-auto-rows: minmax(0, 1fr); row-gap: var(--space-2); margin: 0 0 var(--space-5); break-inside: avoid; }
[data-region] > .diagram { height: 100%; margin: 0; }
.diagram-line { width: 0; border-left: var(--line-weight) solid var(--diagram-line-colour); }
.diagram-line-end { justify-self: end; }
.diagram p { font-size: var(--diagram-text-size); }
.diagram-label { align-self: end; margin: 0; padding-left: var(--space-2); white-space: nowrap; }
.diagram-node { position: relative; display: flex; flex-direction: column; justify-content: center; min-width: 0; }
.diagram-pill { margin: 0; padding: 0 var(--space-3); border-radius: var(--radius-chip); white-space: nowrap; overflow: visible; }
[data-region] > .diagram .diagram-pill { font-size: min(var(--diagram-text-size), calc(var(--region-height) / (var(--diagram-rows)) * ${NODE_TEXT_SHARE})); }
.diagram-note { margin: var(--space-1) 0 0; padding: 0 var(--space-3); }
`;

// The size goes through --diagram-text-size, so the class rules below can scale node text in a region.
const textStyle = (text: DiagramText) => `font-family: var(--${text.role}-family); --diagram-text-size: var(--${text.role}-size); font-weight: var(--${text.role}-weight); line-height: var(--${text.role}-line-height); letter-spacing: var(--${text.role}-tracking); color: var(--${text.colour});`;
const place = (cell: Cell) => `grid-column: ${cell.column} / span ${cell.columnSpan}; grid-row: ${cell.row};`;

const element = (className: string, style: string, children: ElementContent[]): Element => ({ type: "element", tagName: "div", properties: { className: [className], style }, children });
const paragraph = (className: string, style: string, text: string): Element => ({ type: "element", tagName: "p", properties: { className: [className], style }, children: [{ type: "text", value: text }] });

function lineElement(line: DiagramLine, columns: number): Element {
  // The line after the last column sits on the right edge of that column.
  const end = line.column > columns;
  const column = end ? columns : line.column;
  return element(end ? "diagram-line diagram-line-end" : "diagram-line", `grid-column: ${column} / span 1; grid-row: ${line.fromRow} / ${line.toRow + 1}; --diagram-line-colour: var(--${line.colour});`, []);
}

/** Draws a grid diagram as one HTML element: lines first (behind), then labels and nodes in reading order. */
export function renderDiagramHtml(diagram: GridDiagram, className: string): Element {
  const root = element(`diagram ${className}`, `--diagram-columns: ${diagram.columns}; --diagram-head-rows: ${diagram.headRows}; --diagram-rows: ${diagram.rows};`, [
    ...diagram.lines.map((line) => lineElement(line, diagram.columns)),
    ...diagram.labels.map((label) => paragraph("diagram-label", `${place(label.cell)} ${textStyle(label.text)}`, label.text.text)),
    ...diagram.nodes.map((node) =>
      element("diagram-node", place(node.cell), [
        paragraph("diagram-pill", `${textStyle(node.text)} background: var(--${node.fill});`, node.text.text),
        ...node.notes.map((note) => paragraph("diagram-note", textStyle(note), note.text)),
      ]),
    ),
  ]);
  return { ...root, properties: { ...root.properties, dataDiagram: "" } };
}
