import type { Element, Root as HtmlRoot, RootContent as HtmlContent } from "hast";
import type { VariantStyling } from "./components/definition";
import type { ComponentVariants } from "./style";

// D63, D125 (styles/gulf/DESIGN.md "Endnote marker"): the endnote marker has
// two variants, and a style picks one under variants (D26). A source still
// writes [^1]; the marker is not a component a source names, so it is not in
// COMPONENTS, but its variants are chosen and styled the same way.
// - number: the raised note number, and a numbered notes list.
// - chip: the number in a small rounded chip right after the cited word; the
//   notes list shows the same chip (not a link) in place of list numbers.
// The text is the same in both variants (plain-text parity): the CSS block of
// the chosen variant draws the difference. Only the chip variant adds a span
// around each marker and its word (keepMarkersWithWords).

/** The class of the span that holds a marker and the word before it, so that the chip never starts a line. */
const ANCHOR_CLASS = "endnote-anchor";

// The chip's shape is fixed by the variant (no radius role), drawn in px at
// the 9.5 pt body of the A4 design; each length scales with the body role.
const DESIGN_BODY_PX = 38 / 3;
const atBody = (px: number) => `calc(var(--body-size) * ${px / DESIGN_BODY_PX})`;
const CHIP_HEIGHT = atBody(17);
const CHIP_MIN_WIDTH = atBody(18);
const CHIP_SIDE_SPACE = atBody(5);
const CHIP_CORNER = atBody(4);
const GAP_AFTER_WORD = atBody(3);
const RAISE = atBody(1);
const NOTES_CHIP_COLUMN = atBody(28);

const LABEL_TYPE = "font-family: var(--label-family); font-size: var(--label-size); font-weight: var(--label-weight); letter-spacing: var(--label-tracking);";

const NUMBER_CSS = `
sup { line-height: 0; }
a[data-footnote-ref] { text-decoration: none; }
`;

// The notes list draws its chip as generated content from its own counter: a
// grid list item is not a list item, so the list-item counter stops.
const CHIP_CSS = `
.${ANCHOR_CLASS} { white-space: nowrap; }
sup:has(> a[data-footnote-ref]) { vertical-align: baseline; font-size: inherit; line-height: 0; }
a[data-footnote-ref], section[data-footnotes] li::before { display: inline-flex; align-items: center; justify-content: center; box-sizing: border-box; min-width: ${CHIP_MIN_WIDTH}; height: ${CHIP_HEIGHT}; padding: 0 ${CHIP_SIDE_SPACE}; border-radius: ${CHIP_CORNER}; background: var(--accent-tint); color: var(--accent); ${LABEL_TYPE} line-height: 1; font-variant-numeric: tabular-nums lining-nums; text-decoration: none; }
a[data-footnote-ref] { margin-left: ${GAP_AFTER_WORD}; vertical-align: ${RAISE}; }
section[data-footnotes] ol { list-style: none; padding-left: 0; counter-reset: endnote; }
section[data-footnotes] li { display: grid; grid-template-columns: ${NOTES_CHIP_COLUMN} 1fr; align-items: baseline; counter-increment: endnote; }
section[data-footnotes] li::before { content: counter(endnote); grid-column: 1; grid-row: 1; justify-self: start; }
section[data-footnotes] li > * { grid-column: 2; }
`;

export const endnoteMarker = {
  name: "endnote-marker",
  variants: ["number", "chip"],
  renderers: { html: { css: { number: NUMBER_CSS, chip: CHIP_CSS } } },
} as const satisfies VariantStyling;

const isMarker = (node: HtmlContent): node is Element =>
  node.type === "element" && node.tagName === "sup" && node.children.some((child) => child.type === "element" && child.properties.dataFootnoteRef !== undefined);

/**
 * Chip variant: puts each note marker and the word written just before it
 * ("light[^1]") in one span that keeps them on one line: Chrome may break a
 * line before a chip, which is an inline box. A marker after a space or after
 * an element (such as bold text) is left alone. The number variant needs no
 * span (a raised number does not break from its word) and gets none: the span
 * moves Chrome's glyphs by a fraction of a pixel, and Gulf's pages must not change.
 */
export function keepMarkersWithWords(variants: ComponentVariants) {
  if (variants.get(endnoteMarker.name) !== "chip") return undefined;
  const visit = (node: HtmlRoot | HtmlContent) => {
    if (!("children" in node)) return;
    const children = node.children as HtmlContent[];
    for (let i = 0; i < children.length; i++) {
      const child = children[i]!;
      const before = children[i - 1];
      const word = before?.type === "text" ? /\S+$/.exec(before.value) : null;
      if (!isMarker(child) || before?.type !== "text" || word === null) {
        visit(child);
        continue;
      }
      before.value = before.value.slice(0, word.index);
      children[i] = { type: "element", tagName: "span", properties: { className: [ANCHOR_CLASS] }, children: [{ type: "text", value: word[0] }, child] };
    }
  };
  return (tree: HtmlRoot) => visit(tree);
}
