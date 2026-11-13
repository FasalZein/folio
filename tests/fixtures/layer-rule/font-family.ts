import { defineComponent } from "../../../src/components/definition";

// Fixture for the layer rule check (tests/layer-rule.test.ts): a font family name.
export const fixture = defineComponent({
  name: "font-family",
  form: "named-block", purpose: "A layer rule fixture.", example: { fields: {}, body: "Text." },
  schema: {},
  variants: ["plain"],
  renderers: {
    html: {
      render: (content, markdown) => ({ type: "element", tagName: "aside", properties: { className: ["font-family"] }, children: markdown(content.body) }),
      css: {
        plain: `
.font-family { color: var(--ink); }
.font-family p { font-family: "Hanken Grotesk", sans-serif; }
`,
      },
    },
  },
});
