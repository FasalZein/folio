import type { Element, ElementContent } from "hast";
import { defineComponent } from "./definition";

// Ticket #29 (D70, styles/gulf/DESIGN.md "Variants used on the sample sheet"):
// a short label above a title. The source writes `:label[Triage]` on its own
// line directly above a heading, or above the title in a slide title region
// (src/components/named-block.ts checks the place). A card's first-line label
// (src/components/card.ts) is not this component: the approved pages show it
// as plain text in the label role, with no brackets or pill.
//
// The brackets of the bracket variant are drawn as lines, not typed as
// glyphs: they are not in the PDF text, so the text of a page is the same in
// every label variant, and a reader or a search finds the word alone.

/** The class of a drawn label. */
export const LABEL_CLASS = "label";

/** The paragraph a renderer made from the label's words, as the label element. */
export function asLabel(nodes: ElementContent[]): Element {
  const paragraph = nodes.find((node): node is Element => node.type === "element");
  return { type: "element", tagName: "p", properties: { className: [LABEL_CLASS] }, children: paragraph?.children ?? [] };
}

const LABEL_TYPE = "font-family: var(--label-family); font-size: var(--label-size); font-weight: var(--label-weight); line-height: var(--label-line-height); letter-spacing: var(--label-tracking);";

// A label sits close above its title, so the title takes no top margin; the
// label takes the top margin of a section heading instead. A label stays on
// the page of its title (#38: the sample sheet left one alone at a page foot).
const PLACE = `.${LABEL_CLASS} { break-after: avoid; }
* + .${LABEL_CLASS} { margin-top: var(--space-6); }
.${LABEL_CLASS} + :is(h1, h2, h3, h4, h5, h6, p) { margin-top: 0; }`;

export const label = defineComponent({
  name: "label",
  purpose: "A short label above a title, on its own line directly above a heading or above the title of a slide title region. The style draws it as a pill or in brackets.",
  form: "inline",
  schema: {},
  example: { fields: {}, body: ":label[Triage]\n\n## How a walk-in visit finds the right room" },
  variants: ["pill", "bracket"],
  renderers: {
    html: {
      render: (_content, markdown) => asLabel(markdown(_content.body)),
      // On a panel card the label takes the panel text roles (DESIGN.md).
      css: {
        // A filled pill: the tint, or white on a tint card. Text stays ink.
        pill: `
.${LABEL_CLASS} { display: block; width: fit-content; margin: 0 0 var(--space-4); padding: var(--space-1) var(--space-3); ${LABEL_TYPE} color: var(--ink); background: var(--tile); border-radius: var(--radius-chip); }
.card-tile .${LABEL_CLASS} { background: var(--card); }
${PLACE}
`,
        // "[ Triage ]": the brackets in muted, the word in ink. As in the
        // approved prototype, the line is one label size high, so the
        // brackets stand as high as the word.
        bracket: `
.${LABEL_CLASS} { display: flex; align-items: stretch; width: fit-content; margin: 0 0 var(--space-5); ${LABEL_TYPE} line-height: 1; color: var(--ink); }
.${LABEL_CLASS}::before, .${LABEL_CLASS}::after { content: ""; width: calc(var(--space-1) / 2); border: calc(var(--line-weight) / 2) solid var(--muted); }
.${LABEL_CLASS}::before { border-right: 0; margin-right: calc(var(--space-1) * 0.75); }
.${LABEL_CLASS}::after { border-left: 0; margin-left: calc(var(--space-1) * 0.75); }
.card-panel .${LABEL_CLASS} { color: var(--panel-ink); }
.card-panel .${LABEL_CLASS}::before, .card-panel .${LABEL_CLASS}::after { border-color: var(--panel-muted); }
${PLACE}
`,
      },
    },
  },
});
