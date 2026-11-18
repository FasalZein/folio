// D23: page furniture is part of the catalogue: pieces with variants. The
// document type sets which pieces a page carries and their variant
// (src/document-types.ts); the style sets their shape through roles.
// D8: Chrome draws them in its page margin boxes, with its page counters.
//
// Ticket #14 proves the mechanism, not the look: one plain variant per piece,
// placed from roles. Designed variants come later (D48).
//
// D14: the styling here names roles only. Chrome resolves the role variables
// of :root inside a margin box (checked on Chrome 158).

/** The front matter values that page furniture shows. */
export type FurnitureContent = { title: string; confidentiality: string };

/** A page margin box at the head or the foot of the page. A kit's logo takes the top right (src/logos.ts, #109). */
const MARGIN_BOXES = ["top-left", "top-right", "bottom-left", "bottom-center", "bottom-right"] as const;
type MarginBox = (typeof MARGIN_BOXES)[number];

/** Margin box rules that empty every box the furniture uses: for a page with no furniture, such as the cover (#31). */
export const NO_FURNITURE_CSS = MARGIN_BOXES.map((box) => `@${box} { content: none; }`).join("\n");

/**
 * Ticket #21 (D9): Chrome has no string-set, so a margin box cannot show the
 * current section title. The running header shows the page counter in this
 * counter style instead; the print step defines it with one symbol per page,
 * that page's section title (src/running-header.ts).
 */
export const SECTION_COUNTER_STYLE = "folio-section";

/** Plain placement: the label type role and one colour role. */
function plainBox(box: MarginBox, content: string, colour: "muted" | "ink"): string {
  return `@${box} { content: ${content}; font-family: var(--label-family); font-size: var(--label-size); font-weight: var(--label-weight); line-height: var(--label-line-height); letter-spacing: var(--label-tracking); color: var(--${colour}); }`;
}

/**
 * Writes text as a CSS string. A "<" is escaped too, so that the text cannot
 * close the <style> element it sits in.
 */
export function cssString(text: string): string {
  const escaped = text.replace(/[\\"]/g, "\\$&").replace(/\r?\n/g, "\\A ").replace(/</g, "\\3C ");
  return `"${escaped}"`;
}

/** Each piece of page furniture: its variants, each one margin box rule. */
export const FURNITURE = {
  "running-header": { plain: (_: FurnitureContent) => plainBox("top-left", `counter(page, ${SECTION_COUNTER_STYLE})`, "muted") },
  "running-footer": { plain: (c: FurnitureContent) => plainBox("bottom-left", cssString(c.title), "muted") },
  "confidentiality-mark": { plain: (c: FurnitureContent) => plainBox("bottom-center", cssString(c.confidentiality), "ink") },
  "page-number": { plain: (_: FurnitureContent) => plainBox("bottom-right", 'counter(page) " / " counter(pages)', "muted") },
} as const satisfies Record<string, Record<string, (content: FurnitureContent) => string>>;

export type FurnitureName = keyof typeof FURNITURE;

/** The pieces a page carries, each with its variant. */
export type FurnitureSet = { readonly [N in FurnitureName]?: keyof (typeof FURNITURE)[N] };

/** The margin box rules of a furniture set, for inside the @page rule. */
export function furnitureCss(set: FurnitureSet, content: FurnitureContent): string {
  const rules: string[] = [];
  for (const name of Object.keys(FURNITURE) as FurnitureName[]) {
    const variant = set[name];
    if (variant === undefined) continue;
    const variants: Record<string, (c: FurnitureContent) => string> = FURNITURE[name];
    const render = variants[variant];
    // FurnitureSet allows only the variants each piece has.
    if (render === undefined) throw new Error(`no variant ${String(variant)} of ${name}`);
    rules.push(render(content));
  }
  return rules.join("\n");
}
