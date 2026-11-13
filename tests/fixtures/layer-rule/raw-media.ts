import { defineComponent } from "../../../src/components/definition";

// Fixture for the layer rule check (tests/layer-rule.test.ts): a raw size inside media query brackets.
export const fixture = defineComponent({
  name: "raw-media",
  form: "named-block", purpose: "A layer rule fixture.", example: { fields: {}, body: "Text." },
  schema: {},
  variants: ["plain"],
  renderers: {
    html: {
      render: (content, markdown) => ({ type: "element", tagName: "aside", properties: { className: ["raw-media"] }, children: markdown(content.body) }),
      css: {
        plain: `
.raw-media { color: var(--ink); }
@media screen and (max-width: 600px) { .raw-media { padding: var(--space-3); } }
`,
      },
    },
  },
});
