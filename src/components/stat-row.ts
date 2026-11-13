import type { ElementContent } from "hast";
import { FILLS, fillRules } from "./card";
import { defineComponent } from "./definition";

// Ticket #12 proves the fenced data form, not the look: plain styling from
// roles (D14). Ticket #25 adds "ruled" only to prove that a style chooses the
// variant (D26); it is plain too. Ticket #30 adds "tiles", the big number tile
// of the Gulf design note (styles/gulf/DESIGN.md, label-top): each stat is a
// tile with its label at the top, the number, then the caption. Values are
// text, so "98%" or "4.2M" print as written. #18 later fills a value by key
// from a data file (D20).
// D10: the content is valid in every variant. "plain" and "ruled" draw the
// caption as text and do not draw fill or lead.

/** A lead tile sets its number at 1.5 times the number role (DESIGN.md, big number tile). */
const LEAD_NUMBER_SCALE = 1.5;

// The rules plain and ruled share: the value, then the label and the caption.
// The markup puts the label first (the tiles order); order: -1 draws the
// value first here, in paint order too, so the PDF text reads value, label.
const STAT_ROW_CSS = `
.stat-row { display: flex; gap: var(--grid-gutter); margin: 0 0 var(--space-5); break-inside: avoid; }
.stat { flex: 1 1 0; display: flex; flex-direction: column; }
.stat-value { order: -1; margin: 0; font-family: var(--number-family); font-size: var(--number-size); font-weight: var(--number-weight); line-height: var(--number-line-height); letter-spacing: var(--number-tracking); font-variant-numeric: tabular-nums lining-nums; }
.stat-label { margin: var(--space-1) 0 0; font-family: var(--label-family); font-size: var(--label-size); font-weight: var(--label-weight); line-height: var(--label-line-height); letter-spacing: var(--label-tracking); color: var(--muted); }
.stat-caption { margin: var(--space-1) 0 0; font-family: var(--body-family); font-size: var(--body-size); font-weight: var(--body-weight); line-height: var(--body-line-height); letter-spacing: var(--body-tracking); color: var(--muted); }
`;

// One row of equal tiles with the grid gutter of the card grid (#28). The
// tiles share four rows through a subgrid: label, free space, number,
// caption. So the label sits at the top edge, the caption at the foot, and the
// numbers of one row stay level when a label wraps or a caption is missing.
// The markup order is the reading order: label, number, caption. A page of tiles in rows is stat rows one under the
// other, the gutter apart.
const TILES_CSS = `
.stat-row { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); grid-template-rows: auto 1fr auto auto; column-gap: var(--grid-gutter); margin: 0 0 var(--grid-gutter); break-inside: avoid; }
.stat { grid-row: span 4; display: grid; grid-template-rows: subgrid; grid-template-columns: minmax(0, 1fr); row-gap: 0; min-width: 0; padding: var(--space-5); border-radius: var(--radius-card); }
.stat-label { grid-row: 1; margin: 0 0 calc(var(--space-6) + var(--space-2)); font-family: var(--label-family); font-size: var(--label-size); font-weight: var(--label-weight); line-height: var(--label-line-height); letter-spacing: var(--label-tracking); }
.stat-value { grid-row: 3; margin: 0; font-family: var(--number-family); font-size: var(--number-size); font-weight: var(--number-weight); line-height: var(--number-line-height); letter-spacing: var(--number-tracking); font-variant-numeric: tabular-nums lining-nums; }
.stat-lead .stat-value { font-size: calc(var(--number-size) * ${LEAD_NUMBER_SCALE}); }
.stat-caption { grid-row: 4; margin: var(--space-2) 0 0; font-family: var(--body-family); font-size: var(--body-size); font-weight: var(--body-weight); line-height: var(--body-line-height); letter-spacing: var(--body-tracking); }
.stat-panel :is(.stat-label, .stat-caption) { color: var(--panel-muted); }
${fillRules("stat")}
`;

const paragraph = (className: string, text: string): ElementContent => ({
  type: "element",
  tagName: "p",
  properties: { className: [className] },
  children: [{ type: "text", value: text }],
});

export const statRow = defineComponent({
  name: "stat-row",
  purpose: "Shows a few key numbers side by side, each with a short label and an optional caption.",
  form: "fenced",
  example: {
    fields: {
      items: [
        { value: "214", label: "Nights lit", caption: "up 31 on last season", fill: "tile", lead: true },
        { value: "98%", label: "Wick checks on time", caption: undefined, fill: undefined, lead: undefined },
      ],
    },
  },
  schema: {
    items: {
      kind: "list",
      item: {
        value: { kind: "text", required: true },
        label: { kind: "text", required: true },
        caption: { kind: "text", required: false },
        fill: { kind: "choice", values: FILLS, required: false },
        lead: { kind: "flag", required: false },
      },
      required: true,
    },
  },
  variants: ["plain", "ruled", "tiles"],
  variantHelp: {
    plain: "the value, then the label and the caption, as text; fill and lead are not drawn",
    ruled: "as plain, with a rule above each stat; fill and lead are not drawn",
    tiles: "one row of equal tiles: the label at the top, the value, then the caption; fill colours the tile (card, tile or panel; default card); lead true sets the value at 1.5 times the number size",
  },
  renderers: {
    html: {
      // The markup order is the design note's reading order for a tile:
      // label, value, caption. plain and ruled draw the value first with CSS.
      render: (content) => ({
        type: "element",
        tagName: "div",
        properties: { className: ["stat-row"] },
        children: content.fields.items.map(
          (item): ElementContent => ({
            type: "element",
            tagName: "div",
            properties: { className: ["stat", `stat-${item.fill ?? "card"}`, ...(item.lead === true ? ["stat-lead"] : [])] },
            children: [
              paragraph("stat-label", item.label),
              paragraph("stat-value", item.value),
              ...(item.caption === undefined ? [] : [paragraph("stat-caption", item.caption)]),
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
        tiles: TILES_CSS,
      },
    },
  },
});
