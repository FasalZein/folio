import type { Element, Root } from "hast";
import { COVER_CLASS } from "./components/cover";
import type { Logo } from "./kit";
import type { GridBox } from "./slide-layouts";
import type { Style } from "./style";

// #109, D119 (styles/gulf/DESIGN.md "Logo places"): a kit's logos on pages.
// The page cover shows the light logo inside the panel at its top right; every
// other page shows the dark logo in the top margin at the right. Without a kit
// there is no logo and the CSS does not change.
//
// The heights are fixed by D119 for every style (Gulf and GII alike), in CSS px
// on A4, so they are constants here, not roles. Revisit when a style needs its
// own logo size: then they become roles in every style file.
const COVER_LOGO_HEIGHT_PX = 40;
const HEADER_LOGO_HEIGHT_PX = 16;
const MEDIA_TYPES = { png: "image/png", svg: "image/svg+xml" } as const;

// #110, D119: the dark logo on the slide cover (the cover slide is on paper),
// in stage px (D13): 96 high, right edge at x 1760 (the title region's right
// edge), top at y 110. It takes no region, so the cover regions do not change.
const SLIDE_COVER_LOGO = { height: 96, right: 1760, top: 110 } as const;

/** The slide cover logo's box on the stage: the fixed height, the width by the logo's proportions. */
export function slideCoverLogoBox(logo: Logo): GridBox {
  const width = (SLIDE_COVER_LOGO.height * logo.width) / logo.height;
  return { x: SLIDE_COVER_LOGO.right - width, y: SLIDE_COVER_LOGO.top, width, height: SLIDE_COVER_LOGO.height };
}

/** A logo file as a data: URL, unsized: for an image element or a native picture that sets its own box. */
export function logoDataUrl(logo: Logo): string {
  return `data:${MEDIA_TYPES[logo.format]};base64,${logo.data.toString("base64")}`;
}

/**
 * Chrome draws an image in a page margin box, or as generated content, at its
 * own size. So the logo is wrapped in an SVG of the target height, its width
 * by the logo's proportions, and given as a CSS url().
 */
function sizedLogo(logo: Logo, heightPx: number): string {
  return `url(${sizedLogoUrl(logo, heightPx)})`;
}

function sizedLogoUrl(logo: Logo, heightPx: number): string {
  const widthPx = (heightPx * logo.width) / logo.height;
  const href = logoDataUrl(logo);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${widthPx}" height="${heightPx}" viewBox="0 0 ${logo.width} ${logo.height}"><image width="${logo.width}" height="${logo.height}" href="${href}"/></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

/**
 * The margin box rule of the dark logo, for inside the @page rule: right of the
 * top margin, its right edge on the page margin, centred on the header line.
 * Line height 0: else the image sits on a text baseline and the line box's
 * room under it lifts the logo above the middle of the margin.
 * No alternative text: Chrome 158 does not tag a margin box image in the PDF.
 * Owner decision (17 Nov 2026, #109): the header logo stays in the margin box
 * with no alternative text; the cover logo carries the kit name (D58).
 */
export function headerLogoCss(style: Style): string {
  const logos = style.kit?.logos;
  return logos === undefined ? "" : `@top-right { content: ${sizedLogo(logos.dark, HEADER_LOGO_HEIGHT_PX)}; line-height: 0; }`;
}

const COVER_LOGO_CLASS = "cover-logo";

/** The light logo on the cover panel: top right, its top and right edges at the panel padding, level with the label. */
export function coverLogoCss(style: Style): string {
  if (style.kit === undefined) return "";
  return `.${COVER_CLASS} .cover-panel { position: relative; }
.${COVER_CLASS} .${COVER_LOGO_CLASS} { position: absolute; top: var(--space-7); right: var(--space-7); }`;
}

/**
 * A rehype step: puts the light logo into each cover panel as an image with
 * the kit name as its alternative text (D58), so the tagged PDF holds it as a
 * Figure. Chrome 158 tags neither a margin box image nor generated content
 * (::after) in the PDF, so the cover logo is an element.
 */
export function coverLogo(style: Style) {
  const kit = style.kit;
  return (tree: Root) => {
    if (kit === undefined) return;
    const logo: Element = { type: "element", tagName: "img", properties: { className: [COVER_LOGO_CLASS], src: sizedLogoUrl(kit.logos.light, COVER_LOGO_HEIGHT_PX), alt: kit.name }, children: [] };
    const visit = (node: Root | Element) => {
      for (const child of node.children) {
        if (child.type !== "element") continue;
        const classes = child.properties.className;
        if (Array.isArray(classes) && classes.includes("cover-panel")) child.children.unshift(logo);
        else visit(child);
      }
    };
    visit(tree);
  };
}
