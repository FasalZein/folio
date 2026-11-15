import type { Element } from "hast";
import { defineComponent } from "./definition";

// Ticket #29 (D70, styles/gulf/DESIGN.md "Variants used on the sample sheet"):
// the marked part of a title. The source writes `:mark[words]` inside a
// heading or a slide title (src/components/named-block.ts checks the place).
// The marked words stay part of the title text, so the contents list, the
// running header and the bookmarks show the whole title.

const NAME = "mark";

/** The class of the marked words: the mark component's span, and the takeaway's marked words (src/chart-text.ts). */
export const MARK_CLASS = "mark";

export const mark = defineComponent({
  name: NAME,
  purpose: "Marks words inside a heading or a slide title. The style draws them as a grey second part or as a highlight.",
  form: "inline",
  schema: {},
  example: { fields: {}, body: `## How a walk-in visit :${NAME}[finds the right room]` },
  variants: ["grey-part", "marker"],
  renderers: {
    html: {
      render: (content, markdown) => {
        const paragraph = markdown(content.body).find((node): node is Element => node.type === "element");
        return { type: "element", tagName: "span", properties: { className: [MARK_CLASS] }, children: paragraph?.children ?? [] };
      },
      css: {
        // The grey part: muted, or panel-muted on a panel card.
        "grey-part": `
.mark { color: var(--muted); }
.card-panel .mark { color: var(--panel-muted); }
`,
        // A square highlight in the tint (a PowerPoint text highlight is square). Text stays ink.
        marker: `
.mark { padding: 0 var(--space-1); color: var(--ink); background: var(--tile); -webkit-box-decoration-break: clone; box-decoration-break: clone; }
`,
      },
    },
  },
});
