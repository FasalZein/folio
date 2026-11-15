import { defineComponent } from "../../../src/components/definition";

// Fixture for the layer rule check (tests/layer-rule.test.ts): a raw value
// after an interpolation whose string holds ; { } or @ (#73). The CSS
// punctuation in the string is code, so it must not end the declaration. A
// nested template literal is CSS: its punctuation still ends a declaration.
const css = (c: boolean) => `
.raw-interpolation-punctuation { color: var(--ink); }
.raw-interpolation-punctuation p { color: ${c ? "x;" : ""} #a1a1a1; }
.raw-interpolation-punctuation ul { color: ${c ? "x{" : ""} #b2b2b2; }
.raw-interpolation-punctuation ol { color: ${c ? "x}" : ""} #c3c3c3; }
.raw-interpolation-punctuation li { font-size: ${c ? "@x" : ""} small; }
.raw-interpolation-punctuation dt { ${c ? `color: var(--ink);` : ""} font-family: Fixture Sans; }
.raw-interpolation-punctuation dd { ${c ? `color: var(--muted);` : ""} font-size: larger; }
`;

export const fixture = defineComponent({
  name: "raw-interpolation-punctuation",
  form: "named-block", purpose: "A layer rule fixture.", example: { fields: {}, body: "Text." },
  schema: {},
  variants: ["plain"],
  renderers: {
    html: {
      render: (content, markdown) => ({ type: "element", tagName: "aside", properties: { className: ["raw-interpolation-punctuation"] }, children: markdown(content.body) }),
      css: { plain: css(true) },
    },
  },
});
