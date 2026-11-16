import type { Nodes } from "mdast";
import type { LocatedProblem } from "./check";
import { card } from "./card";
import { defineComponent, type ComponentNode } from "./definition";

// Ticket #28: the bento grid of the Gulf design note. Cards (and later
// tiles, #30) sit in equal columns with the style's grid gutter between them;
// each card spans one or more columns. A grid is written with four colons
// around three-colon cards, as deck regions are: ::::grid{columns="3"} ... ::::

const COLUMNS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"] as const;

const columnRules = COLUMNS.map((n) => `.grid-columns-${n} { grid-template-columns: repeat(${n}, minmax(0, 1fr)); }`).join("\n");

export const grid = defineComponent({
  name: "grid",
  purpose: "Places cards side by side in a bento grid of equal columns. Write it with four colons around three-colon cards.",
  form: "named-block",
  schema: {
    columns: { kind: "choice", values: COLUMNS, required: true },
  },
  example: {
    fields: { columns: "3" },
    body: [
      ':::card{fill="panel" span="2"}',
      "Visits in 2026",
      "",
      "### 48,200 visits",
      "",
      "Up 12% on 2025.",
      ":::",
      "",
      ':::card{fill="tile"}',
      "Median wait",
      "",
      "### 19 minutes",
      "",
      "Down from 27 minutes.",
      ":::",
    ].join("\n"),
  },
  variants: ["bento"],
  renderers: {
    html: {
      render: (content, markdown) => ({
        type: "element",
        tagName: "div",
        properties: { className: ["grid", `grid-columns-${content.fields.columns}`] },
        children: markdown(content.body),
      }),
      css: {
        bento: `
.grid { display: grid; gap: var(--grid-gutter); margin: 0 0 var(--space-5); }
.grid > * { margin: 0; min-width: 0; }
${columnRules}
`,
      },
    },
  },
});

/**
 * Checks what one card's schema cannot see: a card's span against the
 * columns of the grid it sits in, and at most one panel card per grid (the
 * Gulf design note allows one panel card per page; a grid is the part of a
 * page that the source shows). Runs on a checked tree (after parseSource or
 * checkComponents) and returns one problem per fault, on the card's line.
 */
export function checkGrids(node: Nodes | ComponentNode, file: string): LocatedProblem[] {
  if (node.type === "folioComponent") {
    const inside = node.content.body.flatMap((child) => checkGrids(child, file));
    return node.name === grid.name ? [...checkCards(node, file), ...inside] : inside;
  }
  return "children" in node ? node.children.flatMap((child) => checkGrids(child, file)) : [];
}

function checkCards(gridNode: ComponentNode, file: string): LocatedProblem[] {
  const columns = Number(gridNode.content.fields.columns);
  const cards = gridNode.content.body.flatMap((child) => (child.type === "folioComponent" && child.name === card.name ? [child] : []));
  let panels = 0;
  return cards.flatMap((child) => cardProblems(child, columns, child.content.fields.fill === "panel" && ++panels > 1, file));
}

const spanOf = (child: ComponentNode) => Number(child.content.fields.span ?? "1");

/** The problems of one card in its grid: a span wider than the grid, and a second panel card. */
function cardProblems(child: ComponentNode, columns: number, secondPanel: boolean, file: string): LocatedProblem[] {
  const line = child.position?.start.line ?? 1;
  const span = spanOf(child);
  const problems: LocatedProblem[] = [];
  if (span > columns) problems.push({ file, line, component: card.name, field: "span", reason: `span ${span} is wider than the grid (columns: ${columns})` });
  if (secondPanel) problems.push({ file, line, component: card.name, field: "fill", reason: "a second panel card in one grid (the style allows one panel card per page)" });
  return problems;
}
