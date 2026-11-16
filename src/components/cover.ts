import type { Element, ElementContent } from "hast";
import type { Nodes } from "mdast";
import { defineComponent } from "./definition";
import type { ReferenceProblem } from "./named-block";
import { asLabel, LABEL_CLASS } from "./label";
import { STAT_FIELDS, tileRow, tilesCss } from "./stat-row";

// Ticket #31 (D24, D45, D78; styles/gulf/DESIGN.md, cover "panel"): the cover
// of a long document, a fixed full page in a flow document (D22). The source
// writes a `cover` fenced block as the first block of the body. The build
// fills its body from the front matter (src/cover.ts, D18): the label line,
// the title (with its marked words, D77) and the meta line. The block's own
// label and meta fields replace the front matter values. Its items are the
// stat row's fields and checks, drawn as the row of tiles under the panel:
// the first tile in the tint, the others white. The page geometry and the
// page with no furniture are in src/render.ts.

/** The class of the cover page root. The overflow check measures each one as a fixed page (src/fixed-pages.ts). */
export const COVER_CLASS = "cover";

/** DESIGN.md: the panel sits above a row of three tiles (src/cover.ts checks the count). */
export const COVER_TILES_MAX = 3;

/**
 * D22, D24: a cover is a full page of a flow document. One problem per cover
 * block in a document of another type (a deck or a one-pager), found in the
 * unchecked tree, so that it is the one reason the build gives.
 */
export function rejectCovers(tree: Nodes, file: string, typeName: string): ReferenceProblem[] {
  const found: ReferenceProblem[] = [];
  const problem = (node: Nodes): ReferenceProblem => ({ file, line: node.position?.start.line ?? 1, reason: `component "${cover.name}": a cover is for flow documents such as a report; a ${typeName} takes no cover` });
  const visit = (node: Nodes) => {
    if (node.type === "code" && node.lang === cover.name) found.push(problem(node));
    if ("children" in node) for (const child of node.children) visit(child);
  };
  visit(tree);
  return found;
}

/** The class prefix of the cover tiles: the stat row tile rules (tilesCss) under their own names. */
const TILE_PREFIX = "cover-stat";

/** Gives each element of a rendered node list a class. */
function withClass(nodes: ElementContent[], className: string): ElementContent[] {
  return nodes.map((node) => (node.type === "element" ? { ...node, properties: { ...node.properties, className: [className] } } : node));
}

export const cover = defineComponent({
  name: "cover",
  purpose:
    "Opens a long document with a full cover page; it must be the first block. The title comes from the front matter. The label (default: the confidentiality mark) and the meta line (default: date, status and version) can be set here. Optional items, like a stat row, become a row of tiles under the panel.",
  form: "fenced",
  example: {
    fields: {
      label: "Annual review 2026",
      meta: undefined,
      items: [
        { value: "48,200", label: "Visits", caption: "in 2026, up 12%" },
        { value: "19 min", label: "Median wait", caption: "down from 27 min" },
        { value: "6", label: "Clinics", caption: undefined },
      ],
    },
  },
  schema: {
    label: { kind: "text", required: false },
    meta: { kind: "text", required: false },
    items: { kind: "list", item: STAT_FIELDS, required: false },
  },
  variants: ["panel"],
  renderers: {
    html: {
      // The body that src/cover.ts writes: the label paragraph, the title heading, the meta paragraph.
      render: (content, markdown): Element => {
        const [labelNode, titleNode, metaNode] = content.body;
        const part = (node: (typeof content.body)[number] | undefined) => (node === undefined ? [] : markdown([node]));
        const labelEl = labelNode === undefined ? [] : [asLabel(part(labelNode))];
        const items = content.fields.items ?? [];
        const tiles = items.map((item, i) => ({ ...item, fill: i === 0 ? ("tile" as const) : ("card" as const) }));
        return {
          type: "element",
          tagName: "section",
          properties: { className: [COVER_CLASS] },
          children: [
            {
              type: "element",
              tagName: "div",
              properties: { className: ["cover-panel", "card-panel"] },
              children: [...labelEl, ...withClass(part(titleNode), "cover-title"), ...withClass(part(metaNode), "cover-meta")],
            },
            ...(tiles.length === 0 ? [] : [tileRow(TILE_PREFIX, tiles)]),
          ],
        };
      },
      css: {
        // The panel card fills the page above the tiles; the label at its top,
        // the title and the meta line at its foot. The cover and the panel
        // clip, so a title or tiles too big for the page fail the overflow
        // check instead of spilling.
        panel: `
.${COVER_CLASS} { display: flex; flex-direction: column; overflow: hidden; page: ${COVER_CLASS}; break-after: page; }
.cover-panel { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; padding: var(--space-7); border-radius: var(--radius-card); overflow: hidden; }
.cover-panel .${LABEL_CLASS} { margin: 0; }
/* Two classes: the label's rule for a title right under it sets a top margin too. */
.cover-panel .cover-title { margin: auto 0 0; font-family: var(--display-family); font-size: var(--display-size); font-weight: var(--display-weight); line-height: var(--display-line-height); letter-spacing: var(--display-tracking); color: var(--panel-ink); text-wrap: balance; white-space: break-spaces; }
/* break-spaces: Chrome writes the bookmark of a heading from its printed lines; a space that hangs at a line end is dropped from the PDF, and the bookmark would read "atevery". */
.cover-meta { margin: var(--space-6) 0 0; font-family: var(--body-family); font-size: var(--body-size); font-weight: var(--body-weight); line-height: var(--body-line-height); letter-spacing: var(--body-tracking); color: var(--panel-muted); }
${tilesCss(TILE_PREFIX)}
.${COVER_CLASS} .${TILE_PREFIX}-row { flex: none; margin: var(--grid-gutter) 0 0; }
`,
      },
    },
  },
});
