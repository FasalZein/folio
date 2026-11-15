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
        // The border colour alone tells a note from a warning: a mark that carries meaning (T3, src/contrast.ts).
        properties: { className: ["callout", `callout-${content.fields.type}`], [CONTRAST_MARK_ATTRIBUTE]: "border-left-color" },
        children: markdown(content.body),
      }),
      css: {
        plain: `
.callout { margin: 0 0 var(--space-3); padding: var(--space-3) var(--space-4); background: var(--card); border-left: var(--line-weight) solid var(--line); border-radius: var(--radius-card); break-inside: avoid; }
.callout > :last-child { margin-bottom: 0; }
.callout-note { border-left-color: var(--status-neutral); }
.callout-warning { border-left-color: var(--status-caution); }
`,
      },
    },
  },
});
