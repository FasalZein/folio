import type { Element } from "hast";
import type { Nodes } from "mdast";
import type { ReferenceProblem } from "./named-block";
import { defineComponent } from "./definition";

// D103, D105, D107: a Markdown pipe table is the data table. The first row is
// the header row; src/components/named-block.ts checks the cells, sets the
// alignment of each unmarked column of numbers to right, and makes the
// component. It has no fields: no title and no source field (D107). Its look
// comes from roles only (line, label, body) until the Gulf look ticket.

const NAME = "data-table";

/** The class of the table element the component renders. */
const TABLE_CLASS = "data-table";

/**
 * D108: a deck has no table slide layout yet, so a pipe table in a slide
 * region or in a slide's speaker notes fails at its source line with this
 * reason (src/deck.ts).
 */
export function rejectTables(tree: Nodes, file: string): ReferenceProblem[] {
  const found: ReferenceProblem[] = [];
  const visit = (node: Nodes) => {
    if (node.type === "table") found.push({ file, line: node.position?.start.line ?? 1, reason: `component "${NAME}": a pipe table on a slide needs the table slide layout, which folio does not have yet; put the table in a report, summary, technical spec, one-pager or case study` });
    else if ("children" in node) for (const child of node.children) visit(child);
  };
  visit(tree);
  return found;
}

export const dataTable = defineComponent({
  name: NAME,
  purpose:
    "A table of data on report, summary, technical spec, one-pager and case study pages; not on a slide yet. The first row is the header row. A cell holds plain text, bold, italic and :data[key]. A column of numbers with no alignment marker aligns right. A heading or a paragraph above it names it, and a plain line below it gives the source.",
  form: "pipe-table",
  schema: {},
  example: {
    fields: {},
    body: ["| Harbour | Lamps lit | Keeper |", "| --- | --- | :---: |", "| North Pier | 14 | Ada |", "| South Mole | 1,250 | Grace |"].join("\n"),
  },
  variants: ["plain"],
  renderers: {
    html: {
      render: (content, markdown) => {
        const table = markdown(content.body).find((node) => node.type === "element") as Element | undefined;
        // named-block.ts makes the body of one table node, which renders as one table element.
        if (table === undefined) throw new Error("a data table renders no table element");
        return { ...table, properties: { ...table.properties, className: [TABLE_CLASS] } };
      },
      css: {
        // D105: the alignment marker of a column (the align attribute) wins over the left-aligned header row.
        // D106: a flow page breaks the table between rows; the header row repeats (a thead is a table header group).
        plain: `
.${TABLE_CLASS} tr { break-inside: avoid; }
.${TABLE_CLASS} th, .${TABLE_CLASS} td { padding: var(--space-2) var(--space-3); }
.${TABLE_CLASS} th:first-child, .${TABLE_CLASS} td:first-child { padding-left: 0; }
.${TABLE_CLASS} th:last-child, .${TABLE_CLASS} td:last-child { padding-right: 0; }
.${TABLE_CLASS} [align="right"] { text-align: right; }
.${TABLE_CLASS} [align="center"] { text-align: center; }
.${TABLE_CLASS} [align="left"] { text-align: left; }
`,
      },
    },
  },
});
