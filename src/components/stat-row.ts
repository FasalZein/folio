import type { ElementContent } from "hast";
import { defineComponent } from "./definition";

// Ticket #12 proves the fenced data form, not the look: plain styling from
// roles (D14). Ticket #25 adds "ruled" only to prove that a style chooses the
// variant (D26); it is plain too. Designed variants come later (D48). Values are
// text, so "98%" or "4.2M" print as written. #18 later fills a value by key
// from a data file (D20).
// The rules both variants share.
const STAT_ROW_CSS = `
.stat-row { display: flex; gap: var(--grid-gutter); margin: 0 0 var(--space-5); break-inside: avoid; }
.stat { flex: 1 1 0; }
.stat-value { margin: 0; font-family: var(--number-family); font-size: var(--number-size); font-weight: var(--number-weight); line-height: var(--number-line-height); letter-spacing: var(--number-tracking); font-variant-numeric: tabular-nums lining-nums; }
.stat-label { margin: var(--space-1) 0 0; font-family: var(--label-family); font-size: var(--label-size); font-weight: var(--label-weight); line-height: var(--label-line-height); letter-spacing: var(--label-tracking); color: var(--muted); }
`;

export const statRow = defineComponent({
  name: "stat-row",
  purpose: "Shows a few key numbers side by side, each with a short label.",
  form: "fenced",
  example: {
    fields: {
      items: [
        { value: "214", label: "Nights lit" },
        { value: "98%", label: "Wick checks on time" },
      ],
    },
  },
  schema: {
    items: {
      kind: "list",
      item: {
        value: { kind: "text", required: true },
        label: { kind: "text", required: true },
      },
      required: true,
    },
  },
  variants: ["plain", "ruled"],
  renderers: {
    html: {
      render: (content) => ({
        type: "element",
        tagName: "div",
        properties: { className: ["stat-row"] },
        children: content.fields.items.map(
          (item): ElementContent => ({
            type: "element",
            tagName: "div",
            properties: { className: ["stat"] },
            children: [
              { type: "element", tagName: "p", properties: { className: ["stat-value"] }, children: [{ type: "text", value: item.value }] },
              { type: "element", tagName: "p", properties: { className: ["stat-label"] }, children: [{ type: "text", value: item.label }] },
            ],
          }),
        ),
      }),
      css: {
        plain: STAT_ROW_CSS,
        // A rule above each stat.
        ruled: `${STAT_ROW_CSS}
.stat { padding-top: var(--space-2); border-top: var(--line-weight) solid var(--line); }
`,
      },
    },
  },
});
