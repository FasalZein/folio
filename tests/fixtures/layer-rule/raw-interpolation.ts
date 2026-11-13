import { defineComponent } from "../../../src/components/definition";

// Fixture for the layer rule check (tests/layer-rule.test.ts): a raw colour passed through an interpolation.
export const fixture = defineComponent({
  name: "raw-interpolation",
  form: "named-block", purpose: "A layer rule fixture.", example: { fields: {}, body: "Text." },
  schema: {},
  variants: ["plain"],
  renderers: {
    html: {
      render: (content, markdown) => ({ type: "element", tagName: "aside", properties: { className: ["raw-interpolation"] }, children: markdown(content.body) }),
      css: {
        plain: `
.raw-interpolation { color: var(--ink); }
.raw-interpolation p { border-color: ${"#a1b2c3"}; }
`,
      },
    },
  },
});
