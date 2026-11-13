import { defineComponent } from "../../../src/components/definition";

// Fixture for the layer rule check (tests/layer-rule.test.ts): a raw colour in each CSS form.
export const fixture = defineComponent({
  name: "raw-colour",
  form: "named-block", purpose: "A layer rule fixture.", example: { fields: {}, body: "Text." },
  schema: {},
  variants: ["plain"],
  renderers: {
    html: {
      render: (content, markdown) => ({ type: "element", tagName: "aside", properties: { className: ["raw-colour"] }, children: markdown(content.body) }),
      css: {
        plain: `
.raw-colour { padding: var(--space-3); color: #1a2b3c; }
.raw-colour-function { background: oklch(70% 0.1 200); }
.raw-colour-named { border-left: var(--line-weight) solid rebeccapurple; }
`,
      },
    },
  },
});
