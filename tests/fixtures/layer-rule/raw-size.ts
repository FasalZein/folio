import { defineComponent } from "../../../src/components/definition";

// Fixture for the layer rule check (tests/layer-rule.test.ts): a raw size.
export const fixture = defineComponent({
  name: "raw-size",
  form: "named-block", purpose: "A layer rule fixture.", example: { fields: {}, body: "Text." },
  schema: {},
  variants: ["plain"],
  renderers: {
    html: {
      render: (content, markdown) => ({ type: "element", tagName: "aside", properties: { className: ["raw-size"] }, children: markdown(content.body) }),
      css: {
        plain: `
.raw-size { color: var(--ink); }
.raw-size p { margin: 0 0 12px; }
.raw-size ul { width: 50cqw; }
.raw-size ol { height: 100cqmin; }
`,
      },
    },
  },
});
