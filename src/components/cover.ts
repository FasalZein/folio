import type { Element, ElementContent } from "hast";
import { defineComponent } from "./definition";
import { asLabel, LABEL_CLASS } from "./label";

// Ticket #31 (D24, D45; styles/gulf/DESIGN.md, cover "panel"): the cover of a
// long document, a fixed full page in a flow document (D22). The source
// writes an empty `cover` fenced block; the build fills its body from the
// front matter (src/cover.ts, D18): a label line, the title, and a meta line.
// The page geometry and the page with no furniture are in src/render.ts.
//
// The row of three tiles under the panel is not built: what fills the tiles
// is an open decision (ticket #31 report). Until it is decided, the panel
// fills the page.

/** The class of the cover page root. The overflow check measures each one as a fixed page (src/fixed-pages.ts). */
export const COVER_CLASS = "cover";

/** Gives each element of a rendered node list a class. */
function withClass(nodes: ElementContent[], className: string): ElementContent[] {
  return nodes.map((node) => (node.type === "element" ? { ...node, properties: { ...node.properties, className: [className] } } : node));
}

export const cover = defineComponent({
  name: "cover",
  purpose: "Opens a long document with a full cover page. Write an empty block as the first block; the build fills the title, date, status, version and confidentiality mark from the front matter.",
  form: "fenced",
  example: { fields: {} },
  schema: {},
  variants: ["panel"],
  renderers: {
    html: {
      // The body that src/cover.ts writes: the label paragraph, the title heading, the meta paragraph.
      render: (content, markdown): Element => {
        const [labelNode, titleNode, metaNode] = content.body;
        const part = (node: (typeof content.body)[number] | undefined) => (node === undefined ? [] : markdown([node]));
        const labelEl = labelNode === undefined ? [] : [asLabel(part(labelNode))];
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
          ],
        };
      },
      css: {
        // The panel card fills the page; the label at its top, the title and the
        // meta line at its foot. The panel clips, so a title too long for the
        // page fails the overflow check instead of spilling past the panel.
        panel: `
.${COVER_CLASS} { display: flex; flex-direction: column; page: ${COVER_CLASS}; break-after: page; }
.cover-panel { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; padding: var(--space-7); border-radius: var(--radius-card); overflow: hidden; }
.cover-panel .${LABEL_CLASS} { margin: 0; }
/* Two classes: the label's rule for a title right under it sets a top margin too. */
.cover-panel .cover-title { margin: auto 0 0; font-family: var(--display-family); font-size: var(--display-size); font-weight: var(--display-weight); line-height: var(--display-line-height); letter-spacing: var(--display-tracking); color: var(--panel-ink); text-wrap: balance; }
.cover-meta { margin: var(--space-6) 0 0; font-family: var(--body-family); font-size: var(--body-size); font-weight: var(--body-weight); line-height: var(--body-line-height); letter-spacing: var(--body-tracking); color: var(--panel-muted); }
`,
      },
    },
  },
});
