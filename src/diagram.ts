import type { Element, ElementContent } from "hast";
import type { RoleName } from "./roles";
import type { TypeRoleName } from "./slide-layouts";

// D66: folio draws every diagram from diagram data: nodes, lines and labels
// on a grid, each naming the roles it is drawn with. Each renderer (HTML now,
// PowerPoint later, D11) draws from this data and from nothing else, so the
// renderers cannot disagree on what a diagram holds. Ticket #32 (the
// timeline) is the first grid diagram (D67); later diagrams (#33, #34) extend
// the data. The HTML drawing below follows styles/gulf/DESIGN.md, "Diagram
// rules", and the approved timeline slide (D74): one card, labels on top,
// full pills, no grid lines drawn.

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
 * The height of one body row of a grid diagram in a deck region: the region
 * less the card's padding, the head rows (label text, one line each) and the
 * row gaps, shared equally by the other rows (DESIGN.md: "Rows share the
 * height equally").
 */
const REGION_ROW_HEIGHT = "((var(--region-height) - 2 * var(--space-6) - var(--diagram-head-rows) * var(--label-size) * var(--label-line-height) - (var(--diagram-rows) - 1) * var(--space-3)) / (var(--diagram-rows) - var(--diagram-head-rows)))";

/**
 * The floor of a pill's text size in a region that is too short, as a share
 * of the label role. Chrome ignores a negative font size, and text at 0 px
 * leaves the PDF, so the text keeps a size that the diagram text check
 * reports, and the text parity check still finds it.
 */
const TOO_SMALL_TEXT_SHARE = 0.5;

/**
 * The HTML drawing of a grid diagram, in roles only (D14), after DESIGN.md
 * "Diagram rules" and the approved timeline slide: the diagram is one white
 * card (card, radius-card); head-row labels sit at the start of their column;
 * nodes are full pills (radius-chip) centred in their rows, the name on one
 * line as on the approved slide. A name longer than its pill runs past the
 * pill's end; how such a name is drawn is not designed yet.
 *
 * In a deck region the card takes the region's whole height
 * (src/deck-render.ts sets --region-height on each region) and the rows share
 * it. A pill's text is its role size, or smaller when the row is too short for
 * the text line and the pill's padding; the diagram text check then fails the
 * build when the text falls under the smallest type role (D66). On a page the
 * card takes the column width and the height of its rows.
 */
export const DIAGRAM_CSS = `
.diagram { position: relative; box-sizing: border-box; display: grid; grid-template-columns: repeat(var(--diagram-columns), minmax(0, 1fr)); grid-template-rows: repeat(var(--diagram-head-rows), auto); grid-auto-rows: auto; row-gap: var(--space-3); align-items: center; margin: 0 0 var(--space-5); padding: var(--space-6); background: var(--card); border-radius: var(--radius-card); break-inside: avoid; }
[data-region] > .diagram { height: 100%; margin: 0; grid-auto-rows: minmax(0, 1fr); }
.diagram-line { align-self: stretch; width: 0; border-left: var(--line-weight) solid var(--diagram-line-colour); }
.diagram-line-end { justify-self: end; }
.diagram p { font-size: var(--diagram-text-size); }
.diagram-label { align-self: end; margin: 0; white-space: nowrap; }
.diagram-node { position: relative; display: flex; flex-direction: column; justify-content: center; min-width: 0; }
.diagram .diagram-pill { --pill-text-size: var(--diagram-text-size); margin: 0; padding: var(--space-4) var(--space-6); border-radius: var(--radius-chip); font-size: var(--pill-text-size); white-space: nowrap; }
[data-region] > .diagram .diagram-pill { --pill-text-size: max(calc(var(--label-size) * ${TOO_SMALL_TEXT_SHARE}), min(var(--diagram-text-size), calc((${REGION_ROW_HEIGHT} - 2 * var(--space-4)) / var(--diagram-line-height)))); }
.diagram-note { margin: var(--space-1) 0 0; padding: 0 var(--space-6); }
`;

// The size goes through --diagram-text-size, so the class rules below can scale node text in a region.
const textStyle = (text: DiagramText) => `font-family: var(--${text.role}-family); --diagram-text-size: var(--${text.role}-size); font-weight: var(--${text.role}-weight); --diagram-line-height: var(--${text.role}-line-height); line-height: var(--diagram-line-height); letter-spacing: var(--${text.role}-tracking); color: var(--${text.colour});`;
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
