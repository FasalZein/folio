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

/** The class of a grid label; the diagram fit check (src/fixed-pages.ts) fails a label wider than its cells. */
export const DIAGRAM_LABEL_CLASS = "diagram-label";

/** The height that all notes of a diagram take: one label line and its top margin each (D80). */
const NOTE_LINES_HEIGHT = "(var(--diagram-note-lines) * (var(--label-size) * var(--label-line-height) + var(--space-1)))";

/**
 * The height of one node's pill in a deck region: the region less the card's
 * padding, the head rows (label text, one line each), the row gaps and the
 * notes, shared equally by the node rows. The rows then share what is left
 * over equally (DESIGN.md: "Rows share the height equally"): a row with
 * notes is taller by its notes.
 */
const REGION_PILL_HEIGHT = `((var(--region-height) - 2 * var(--space-6) - var(--diagram-head-rows) * var(--label-size) * var(--label-line-height) - (var(--diagram-rows) - 1) * var(--space-3) - ${NOTE_LINES_HEIGHT}) / (var(--diagram-rows) - var(--diagram-head-rows)))`;

/**
 * The floor of a pill's text size in a region that is too short, as a share
 * of the label role. Chrome ignores a negative font size, and text at 0 px
 * leaves the PDF, so the text keeps a size that the diagram text check
 * reports, and the text parity check still finds it.
 */
const TOO_SMALL_TEXT_SHARE = 0.5;

/**
 * The HTML drawing of a grid diagram, in roles only (D14), after DESIGN.md
 * "Diagram rules", the approved timeline slide (D74) and D80: the diagram is
 * one white card (card, radius-card); head-row labels sit at the start of
 * their column; each node is a full pill (radius-chip) on its own row, with
 * its notes under it in the label role. A node's box runs from its first
 * column to the card's edge, and the pill takes its share of that box
 * (--pill-share), so the pill marks the true columns and a note line runs
 * past the pill's end and wraps only at the card's edge.
 *
 * The node text sits in the pill on one line. When it does not fit, it sits
 * just after the pill's end in ink, or just before the pill's start when the
 * card has no room after the pill (D80). The pill is positioned for that, so
 * its notes are positioned too: Chrome paints positioned boxes after the
 * others, and the PDF text must keep the reading order (text parity, T4). PLACE_NAMES measures this in Chrome,
 * at build time, once the fonts have loaded. Until the script runs (or in a
 * browser with scripts off) each name carries its pill's fill, so a name
 * longer than its pill stays readable on a longer chip (panel-ink is white:
 * on the card it would vanish). Only print is exact; the PDF always has the
 * script's placement.
 *
 * In a deck region the card takes the region's whole height
 * (src/deck-render.ts sets --region-height on each region) and the rows share
 * it: the body rows are auto rows, which the grid stretches equally (the
 * head rows are min-content, so they keep their height); their minimum is 0,
 * so too many rows share the region instead of pushing past it. A pill's text is its
 * role size, or smaller when the region is too short for every pill's text
 * line and padding and every note line; the diagram text check then fails the build when the text falls
 * under the smallest type role (D66). On a page the card takes the column
 * width and the height of its rows.
 */
export const DIAGRAM_CSS = `
.diagram { position: relative; box-sizing: border-box; display: grid; grid-template-columns: repeat(var(--diagram-columns), minmax(0, 1fr)); grid-template-rows: repeat(var(--diagram-head-rows), min-content); grid-auto-rows: auto; row-gap: var(--space-3); align-items: center; margin: 0 0 var(--space-5); padding: var(--space-6); background: var(--card); border-radius: var(--radius-card); break-inside: avoid; }
[data-region] > .diagram { height: 100%; margin: 0; grid-auto-rows: minmax(0, auto); }
.diagram-line { align-self: stretch; width: 0; border-left: var(--line-weight) solid var(--diagram-line-colour); }
.diagram-line-end { justify-self: end; }
.diagram p { font-size: var(--diagram-text-size); }
.diagram-label { align-self: end; margin: 0; white-space: nowrap; }
.diagram-node { display: flex; flex-direction: column; align-items: flex-start; justify-content: center; min-width: 0; }
.diagram .diagram-pill { --pill-text-size: var(--diagram-text-size); position: relative; box-sizing: border-box; display: flex; align-items: center; width: calc(100% * var(--pill-share)); min-height: calc(var(--pill-text-size) * var(--diagram-line-height) + 2 * var(--space-4)); border-radius: var(--radius-chip); }
[data-region] > .diagram .diagram-pill { --pill-text-size: max(calc(var(--label-size) * ${TOO_SMALL_TEXT_SHARE}), min(var(--diagram-text-size), calc((${REGION_PILL_HEIGHT} - 2 * var(--space-4)) / var(--diagram-line-height)))); }
.diagram .diagram-name { margin: 0; padding: var(--space-4) var(--space-6); font-size: var(--pill-text-size); white-space: nowrap; }
.diagram:not([data-names-placed]) .diagram-name { box-sizing: border-box; flex: none; width: max-content; min-width: 100%; border-radius: var(--radius-chip); background: var(--diagram-pill-fill); }
.diagram [data-name-place] > .diagram-name { position: absolute; top: 0; color: var(--ink); }
.diagram [data-name-place="after"] > .diagram-name { left: 100%; padding-inline: var(--space-3) 0; }
.diagram [data-name-place="before"] > .diagram-name { right: 100%; padding-inline: 0 var(--space-3); }
.diagram-note { position: relative; margin: var(--space-1) 0 0; padding: 0 var(--space-6); }
`;

/**
 * Places each node text that does not fit in its pill (D80): just after the
 * pill, or just before it when the card has no room after it, or on the side
 * with more room when neither fits. It runs in Chrome where the diagram is
 * drawn: once the diagram is parsed, again when the fonts have loaded (the
 * PDF and the build checks measure after that), and on a resize of the
 * browser window. The screen layout of a page is as wide as its printed
 * column (src/render.ts screenRule), so the placement holds in print.
 */
const PLACE_NAMES = `(() => {
  const diagram = document.currentScript.parentElement;
  const place = () => {
    diagram.setAttribute("data-names-placed", "");
    const box = diagram.getBoundingClientRect();
    const style = getComputedStyle(diagram);
    const start = box.left + parseFloat(style.paddingLeft);
    const end = box.right - parseFloat(style.paddingRight);
    for (const pill of diagram.querySelectorAll(".diagram-pill")) {
      pill.removeAttribute("data-name-place");
      const name = pill.querySelector(".diagram-name");
      const shape = pill.getBoundingClientRect();
      if (name.getBoundingClientRect().width <= shape.width) continue;
      pill.setAttribute("data-name-place", "after");
      if (name.getBoundingClientRect().right <= end) continue;
      pill.setAttribute("data-name-place", "before");
      if (name.getBoundingClientRect().left >= start) continue;
      pill.setAttribute("data-name-place", end - shape.right >= shape.left - start ? "after" : "before");
    }
  };
  place();
  document.fonts.ready.then(place);
  addEventListener("resize", place);
})();`;

// The size goes through --diagram-text-size and the colour through --diagram-text-colour, so the class rules above can scale node text in a region and colour a node text placed outside its pill.
const textStyle = (text: DiagramText) => `font-family: var(--${text.role}-family); --diagram-text-size: var(--${text.role}-size); font-weight: var(--${text.role}-weight); --diagram-line-height: var(--${text.role}-line-height); line-height: var(--diagram-line-height); letter-spacing: var(--${text.role}-tracking); color: var(--${text.colour});`;
const place = (cell: Cell) => `grid-column: ${cell.column} / span ${cell.columnSpan}; grid-row: ${cell.row};`;

const element = (className: string, style: string, children: ElementContent[]): Element => ({ type: "element", tagName: "div", properties: { className: [className], style }, children });
const paragraph = (className: string, style: string, text: string): Element => ({ type: "element", tagName: "p", properties: { className: [className], style }, children: [{ type: "text", value: text }] });

/** A node's box: from its first column to the last column of the grid, with the pill's share of it. */
function nodeElement(node: DiagramNode, columns: number): Element {
  const toEnd = columns - node.cell.column + 1;
  return element("diagram-node", `grid-column: ${node.cell.column} / -1; grid-row: ${node.cell.row}; --pill-share: ${node.cell.columnSpan / toEnd};`, [
    element("diagram-pill", `${textStyle(node.text)} --diagram-pill-fill: var(--${node.fill}); background: var(--diagram-pill-fill);`, [paragraph("diagram-name", "", node.text.text)]),
    ...node.notes.map((note) => paragraph("diagram-note", textStyle(note), note.text)),
  ]);
}

function lineElement(line: DiagramLine, columns: number): Element {
  // The line after the last column sits on the right edge of that column.
  const end = line.column > columns;
  const column = end ? columns : line.column;
  return element(end ? "diagram-line diagram-line-end" : "diagram-line", `grid-column: ${column} / span 1; grid-row: ${line.fromRow} / ${line.toRow + 1}; --diagram-line-colour: var(--${line.colour});`, []);
}

/** Draws a grid diagram as one HTML element: lines first (behind), then labels and nodes in reading order, then the script that places node texts. */
export function renderDiagramHtml(diagram: GridDiagram, className: string): Element {
  const root = element(`diagram ${className}`, `--diagram-columns: ${diagram.columns}; --diagram-head-rows: ${diagram.headRows}; --diagram-rows: ${diagram.rows}; --diagram-note-lines: ${diagram.nodes.reduce((lines, node) => lines + node.notes.length, 0)};`, [
    ...diagram.lines.map((line) => lineElement(line, diagram.columns)),
    ...diagram.labels.map((label) => paragraph(DIAGRAM_LABEL_CLASS, `${place(label.cell)} ${textStyle(label.text)}`, label.text.text)),
    ...diagram.nodes.map((node) => nodeElement(node, diagram.columns)),
    { type: "element", tagName: "script", properties: {}, children: [{ type: "text", value: PLACE_NAMES }] },
  ]);
  return { ...root, properties: { ...root.properties, dataDiagram: "" } };
}
