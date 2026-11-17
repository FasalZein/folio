import { CONTRAST_MARK_ATTRIBUTE } from "../contrast";
import { defineComponent } from "./definition";

// Ticket #11 proves the named block form, not the look: a small fixed set of
// types and plain styling from roles. Designed variants come later (D48).
export const callout = defineComponent({
  name: "callout",
  purpose: "Sets a short note or warning apart from the text around it.",
  form: "named-block",
  schema: {
    type: { kind: "choice", values: ["note", "warning"], required: true },
  },
  example: {
    fields: { type: "warning" },
    body: "Close the south shutter before the storm arrives.",
  },
  variants: ["plain"],
  renderers: {
    html: {
      render: (content, markdown) => ({
        type: "element",
        tagName: "aside",
        // The accent colour alone tells a note from a warning: a mark that carries meaning (T3, src/contrast.ts).
        // #124: the card holds the colour in border-left-color but draws no border, which would bend with the
        // rounded corners; its ::before draws a straight bar in that colour in the left padding, beside the text.
        // It is inset by the vertical padding, not by the corner radius: a one-line Gulf card (about 38 px) is
        // shorter than its two 20 px corners. At space-2 from the edge the bar clears Gulf's corner curves.
        // The check still holds the colour to the paper outside the card too, as before: stricter than needed.
        properties: { className: ["callout", `callout-${content.fields.type}`], [CONTRAST_MARK_ATTRIBUTE]: "border-left-color" },
        children: markdown(content.body),
      }),
      css: {
        plain: `
.callout { position: relative; margin: 0 0 var(--space-3); padding: var(--space-3) var(--space-4) var(--space-3) calc(var(--space-4) + var(--line-weight)); background: var(--card); border-left-color: var(--line); border-radius: var(--radius-card); break-inside: avoid; }
.callout::before { content: ""; position: absolute; left: var(--space-2); top: var(--space-3); bottom: var(--space-3); border-left: var(--line-weight) solid; border-left-color: inherit; }
.callout > :last-child { margin-bottom: 0; }
.callout-note { border-left-color: var(--status-neutral); }
.callout-warning { border-left-color: var(--status-caution); }
`,
      },
    },
  },
});
