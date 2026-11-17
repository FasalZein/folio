import type { ElementContent } from "hast";
import type { Paragraph } from "mdast";
import { defineComponent, type MarkdownBody } from "./definition";

// Ticket #28: the card of the Gulf design note (styles/gulf/DESIGN.md,
// "Variants used on the sample sheet"): variant "filled", a flat fill with no
// border and no shadow, in one of three fills. The bracket label and the big
// number tile are later tickets (#29, #30); here the label is set in the
// label role. A card sits in a grid (src/components/grid.ts) or alone.

/** The columns a card may span. A grid checks the span against its own column count (checkGrids). */
export const SPANS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"] as const;

/**
 * The label is the first paragraph of the body when a heading follows it:
 * "Median wait", then "### 19 minutes". A body with no heading has no label.
 * A named block takes no [label] (src/components/named-block.ts), so the label
 * is a plain first line.
 */
function splitLabel(body: MarkdownBody): { label: Paragraph | undefined; rest: MarkdownBody } {
  const [first, ...rest] = body;
  const hasLabel = first?.type === "paragraph" && rest.some((node) => node.type === "heading");
  return hasLabel ? { label: first, rest } : { label: undefined, rest: body };
}

const withClass = (className: string) => (node: ElementContent): ElementContent =>
  node.type === "element" ? { ...node, properties: { ...node.properties, className: [className] } } : node;

/** The three fills of the Gulf design note: "card" is white, "tile" the tint, "panel" the one dark card. */
export const FILLS = ["card", "tile", "panel"] as const;

/**
 * The fill rules for the classes `<prefix>-card`, `<prefix>-tile` and
 * `<prefix>-panel`: one definition of a fill for the card and the stat row
 * tile (#30). Text on the tint stays ink: muted on tile fails contrast
 * (DESIGN.md).
 */
export const fillRules = (prefix: string): string => `
.${prefix}-card { background: var(--card); color: var(--ink); }
.${prefix}-tile { background: var(--tile); color: var(--ink); }
.${prefix}-panel { background: var(--panel); color: var(--panel-ink); }
.${prefix}-panel a { color: var(--panel-ink); }
`;

const spanRules = SPANS.map((n) => `.card-span-${n} { grid-column: span ${n}; }`).join("\n");

export const card = defineComponent({
  name: "card",
  purpose: "A rounded card: an optional label line, a heading as its title, then short text. In a grid it spans one or more columns.",
  form: "named-block",
  schema: {
    fill: { kind: "choice", values: FILLS, required: false },
    span: { kind: "choice", values: SPANS, required: false },
  },
  example: {
    fields: { fill: "tile", span: "1" },
    body: "Median wait\n\n### 19 minutes\n\nDown from 27 minutes in 2025.",
  },
  variants: ["filled"],
  renderers: {
    html: {
      render: (content, markdown) => {
        const { label, rest } = splitLabel(content.body);
        return {
          type: "element",
          tagName: "div",
          properties: { className: ["card", `card-${content.fields.fill ?? "card"}`, `card-span-${content.fields.span ?? "1"}`] },
          children: [...(label === undefined ? [] : markdown([label]).map(withClass("card-label"))), ...markdown(rest)],
        };
      },
      css: {
        filled: `
.card { display: flex; flex-direction: column; gap: var(--space-2); margin: 0 0 var(--space-3); padding: var(--space-5); border-radius: var(--radius-card); break-inside: avoid; --page-room: calc(var(--page-content-height) - 2 * var(--space-5)); }
.card > * { margin: 0; }
.card > .card-label { margin-bottom: var(--space-4); font-family: var(--label-family); font-size: var(--label-size); font-weight: var(--label-weight); line-height: var(--label-line-height); letter-spacing: var(--label-tracking); }
.card > :is(h1, h2, h3, h4, h5, h6) { font-family: var(--heading-family); font-size: var(--heading-size); font-weight: var(--heading-weight); line-height: var(--heading-line-height); letter-spacing: var(--heading-tracking); color: inherit; }
${fillRules("card")}
.card-panel > .card-label { color: var(--panel-muted); }
${spanRules}
`,
      },
    },
  },
});
