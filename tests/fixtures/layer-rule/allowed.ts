import { defineComponent } from "../../../src/components/definition";

// Fixture for the layer rule check (tests/layer-rule.test.ts): only allowed values, so no hit.
// The rule skips code comments such as this one: color: #fff; margin: 12px.
const role = "ink";

export const fixture = defineComponent({
  name: "allowed",
  form: "named-block", purpose: "A layer rule fixture.", example: { fields: {}, body: "Text." },
  schema: {},
  variants: ["plain"],
  renderers: {
    html: {
      render: (content, markdown) => ({ type: "element", tagName: "aside", properties: { className: ["allowed"] }, children: markdown(content.body) }),
      css: {
        plain: `
/* CSS comments are skipped too: color: red; font-family: serif; */
.allowed { margin: 0 0 var(--space-3); padding: 0px; color: var(--ink); background: transparent; }
.allowed p { font-family: inherit; line-height: 1.4; width: 100%; border-color: currentColor; }
.allowed a:hover { break-inside: avoid; }
.allowed span { width: calc(100cqw / 3); height: min(100cqh, 100cqi, 100cqb); }
.allowed em { color: var(--${role}); border-color: ${"var(--rule)"}; }
@media screen and (orientation: landscape) { .allowed { margin: 0; } }
`,
      },
    },
  },
});
