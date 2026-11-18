import type { Element } from "hast";
import type { Nodes } from "mdast";
import type { ReferenceProblem } from "./named-block";
import { defineComponent } from "./definition";
import type { RegionName, SlideLayoutName } from "../slide-layouts";

// D103, D105, D107: a Markdown pipe table is the data table. The first row is
// the header row; src/components/named-block.ts checks the cells, sets the
// alignment of each unmarked column of numbers to right, and makes the
// component. It has no fields: no title and no source field (D107). Its look
// names roles only (D14); the style picks one of two variants (D26, #98):
// open-rules (Gulf, styles/gulf/DESIGN.md "Data table") or white-card (round
// option B of #89, the same rules in a white card).

const NAME = "data-table";
/** D108: the table slide layout and its table region (src/slide-layouts.ts). */
export const TABLE_SLIDE_LAYOUT = "data-table" satisfies SlideLayoutName;
export const TABLE_REGION = "table" satisfies RegionName<typeof TABLE_SLIDE_LAYOUT>;

/** The class of the table element the component renders. */
const TABLE_CLASS = "data-table";
/** The class of a body cell that holds a number (src/components/named-block.ts). */
export const NUMBER_CELL_CLASS = "number";

/**
 * D130: a cell text that counts as a number in a data table (D105). The chart
 * value form (NUMBER in src/components/check.ts: digits, D82 comma groups,
 * decimals) with an optional sign (+, - or U+2212) and a currency sign before
 * it, and an optional unit after it: a percent sign, up to three letters set
 * tight ("3.5m", "12bps", "5GB") or one lowercase word after a space
 * ("21 min"). Owner, 18 Nov 2026: dates stay text, so "1 April" and "5 GB" do
 * not count. Chart values (D82, D84) keep NUMBER.
 */
export const TABLE_NUMBER = /^[+\-\u2212]?[$€£¥]?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?(%|[A-Za-z]{1,3}| [a-z]+)?$/;

// D105, D106, styles/gulf/DESIGN.md "Data table": the rules both variants share.
// The alignment marker of a column (the align attribute) wins over the left-aligned header row.
// A flow page breaks the table between rows; the header row repeats (a thead is a table header group).
// The source line (D107) is the plain paragraph right under the table.
// Separate borders: collapsed ones leave gaps at the column edges and draw the repeated header rule double in Chrome.
const SHARED_CSS = `
.${TABLE_CLASS} { width: 100%; margin: var(--space-4) 0 var(--space-3); border-collapse: separate; border-spacing: 0; }
.${TABLE_CLASS} tr { break-inside: avoid; }
.${TABLE_CLASS} th { vertical-align: bottom; border-bottom: var(--line-weight) solid var(--ink); }
.${TABLE_CLASS} td { vertical-align: top; border-bottom: var(--line-weight) solid var(--line); }
.${TABLE_CLASS} th, .${TABLE_CLASS} td { padding: var(--space-2) var(--space-4) var(--space-2) 0; }
.${TABLE_CLASS} th:last-child, .${TABLE_CLASS} td:last-child { padding-right: 0; }
.${TABLE_CLASS} [align="right"] { text-align: right; }
.${TABLE_CLASS} [align="center"] { text-align: center; }
.${TABLE_CLASS} [align="left"] { text-align: left; }
.${TABLE_CLASS} .${NUMBER_CELL_CLASS} { white-space: nowrap; }
.${TABLE_CLASS} + p { color: var(--muted); }
`;

/**
 * D108: on a deck a pipe table goes only in the table region of the table
 * slide layout, so a pipe table in another region or in a slide's speaker
 * notes fails at its source line with this reason (src/deck.ts).
 */
export function rejectTables(tree: Nodes, file: string): ReferenceProblem[] {
  const found: ReferenceProblem[] = [];
  const visit = (node: Nodes) => {
    if (node.type === "table") found.push({ file, line: node.position?.start.line ?? 1, reason: `component "${NAME}": a pipe table on a slide goes in the table region of the table slide layout: start its slide with ::slide{layout="${TABLE_SLIDE_LAYOUT}"} and put the table in its :::${TABLE_REGION} block` });
    else if ("children" in node) for (const child of node.children) visit(child);
  };
  visit(tree);
  return found;
}

export const dataTable = defineComponent({
  name: NAME,
  purpose:
    "A table of data on report, summary, technical spec, one-pager and case study pages, and in the table region of the data-table slide layout. The first row is the header row. A cell holds plain text, bold, italic and :data[key]. A column of numbers with no alignment marker aligns right; a number may carry a sign or a unit (31%, +4.2, $1,200, 21 min). A heading or a paragraph above it names it, and a plain line below it gives the source.",
  form: "pipe-table",
  schema: {},
  example: {
    fields: {},
    body: ["| Harbour | Lamps lit | Keeper |", "| --- | --- | :---: |", "| North Pier | 14 | Ada |", "| South Mole | 1,250 | Grace |"].join("\n"),
  },
  variants: ["open-rules", "white-card"],
  renderers: {
    html: {
      render: (content, markdown) => {
        const table = markdown(content.body).find((node) => node.type === "element") as Element | undefined;
        // named-block.ts makes the body of one table node, which renders as one table element.
        if (table === undefined) throw new Error("a data table renders no table element");
        return { ...table, properties: { ...table.properties, className: [TABLE_CLASS] } };
      },
      css: {
        // On the paper, no card; every body row has its rule, the last one too.
        "open-rules": SHARED_CSS,
        // In a white card with its inner space; the last body row has no rule.
        "white-card": [
          SHARED_CSS,
          `
.${TABLE_CLASS} { background: var(--card); border-radius: var(--radius-card); padding: var(--space-3) var(--space-5) var(--space-4); }
.${TABLE_CLASS} tr:last-child td { border-bottom: 0; }
`,
        ],
      },
    },
  },
});
