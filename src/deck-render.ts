import type { Element, Root as HastRoot } from "hast";
import type { Deck, Slide } from "./deck";
import type { FrontMatter } from "./front-matter";
import { BASE_CSS, componentCss, fontFaces, roleVariables, treeToHtml, typeRole } from "./render";
import { regionsOf, STAGE, type GridBox, type Region, type TypeRoleName } from "./slide-layouts";
import { ROLE_NAMES } from "./roles";
import type { Style } from "./style";

// The HTML renderer of a deck (D13): each slide is one page of the document
// type's page size, and each filled region is a box placed on the slide grid
// by the layout data in src/slide-layouts.ts. D14: the styling here names
// roles only; the boxes are layout data, written as shares of the stage.
// Speaker notes are left out: they are plain data for the PowerPoint renderer.
// Deck page furniture: none yet (ticket #16).

/**
 * A grid box as CSS: shares of the slide, so the box follows the page size.
 * --region-height is the box height as a length: a diagram scales its text
 * to fill the region (D66, src/diagram.ts), and CSS has no share of a
 * height that a font size can use.
 */
function boxStyle(box: GridBox, slideHeightMm: number): string {
  const share = (n: number, of: number) => `${((n / of) * 100).toFixed(4)}%`;
  return `left: ${share(box.x, STAGE.width)}; top: ${share(box.y, STAGE.height)}; width: ${share(box.width, STAGE.width)}; height: ${share(box.height, STAGE.height)}; --region-height: ${((box.height / STAGE.height) * slideHeightMm).toFixed(4)}mm;`;
}

async function slideElement(slide: Slide, slideHeightMm: number): Promise<Element> {
  const roles = new Map<string, Region>(regionsOf(slide.layout));
  const regions: Element[] = [];
  for (const region of slide.regions) {
    const definition = roles.get(region.name);
    // parseDeck keeps only regions of the slide's layout.
    if (definition === undefined) throw new Error(`layout ${slide.layout} has no region ${region.name}`);
    const html = (await treeToHtml.run({ type: "root", children: region.body })) as HastRoot;
    regions.push({
      type: "element",
      tagName: "div",
      properties: { className: ["region", `region-${definition.role}`], dataRegion: region.name, dataSourceLine: region.line, style: boxStyle(definition.box, slideHeightMm) },
      children: html.children.filter((child): child is Element => child.type === "element"),
    });
  }
  return {
    type: "element",
    tagName: "section",
    properties: { className: ["slide", `slide-${slide.layout}`], dataSlide: slide.number, dataSourceLine: slide.line },
    children: regions,
  };
}

const REGION_ROLES: readonly TypeRoleName[] = ["display", "title", "heading", "body", "label", "number"];

// A tracking of 0 or in em needs no scaling: em follows the scaled font size.
const TRACKING_FOLLOWS_SIZE = /^0$|(^|[\d.])em$/;

/**
 * D73: on a slide every type role is its print value times the slide type
 * scale. The type role variables are written again, scaled, after the print
 * ones, so region text, every heading level and every component scale alike.
 */
function slideTypeVariables(style: Style): string {
  const lines: string[] = [];
  for (const role of ROLE_NAMES) {
    const value = style.roles[role];
    if (typeof value !== "object") continue;
    lines.push(`--${role}-size: calc(${value.size} * var(--slide-type-scale));`);
    if (!TRACKING_FOLLOWS_SIZE.test(value.tracking)) lines.push(`--${role}-tracking: calc(${value.tracking} * var(--slide-type-scale));`);
  }
  return `:root {\n${lines.join("\n")}\n}`;
}

// The slide fills the page; the regions sit on it, and each clips its content
// so that the overflow build check names the region that is too full.
// PowerPoint never breaks a line at a soft hyphen (#61), so Chrome does not either.
// D73: rem keeps the print body size, so spacing steps, radius and line
// weight given in rem do not scale with the type.
const DECK_CSS = `
html { font-size: calc(var(--body-size) / var(--slide-type-scale)); }
.slide { position: relative; box-sizing: border-box; overflow: visible; background: var(--paper); }
.slide + .slide { break-before: page; }
.region { position: absolute; overflow: hidden; hyphens: none; }
.region > :last-child { margin-bottom: 0; }
${REGION_ROLES.map((role) => `.region-${role}, .region-${role} h1, .region-${role} h2, .region-${role} h3 { ${typeRole(role)} }`).join("\n")}
`;

/** The page rule and the slide size: the deck's page has no margins, so the slide is the whole page. */
function pageCss(frontMatter: FrontMatter): string {
  const { widthMm, heightMm } = frontMatter.type.pageSize;
  return `@page { size: ${widthMm}mm ${heightMm}mm; margin: 0; }
.slide { width: ${widthMm}mm; height: ${heightMm}mm; }`;
}

// In a browser window the HTML file shows the slides one under the other on a
// ground. Every rule sits under @media screen, so the PDF does not change.
const SCREEN_CSS = `@media screen {
html { background: var(--line); }
body { padding: var(--space-6) 0; }
.slide { margin: 0 auto var(--space-6); }
}`;

/** Turns a checked deck into a complete HTML page in the given style: one page per slide. */
export async function renderDeck(deck: Deck, style: Style, frontMatter: FrontMatter): Promise<string> {
  const tree: HastRoot = { type: "root", children: await Promise.all(deck.slides.map((slide) => slideElement(slide, frontMatter.type.pageSize.heightMm))) };
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
${fontFaces(style)}
${roleVariables(style)}
${slideTypeVariables(style)}
${pageCss(frontMatter)}
${BASE_CSS}
${componentCss(style)}
${DECK_CSS}
${SCREEN_CSS}
</style>
</head>
<body>
${treeToHtml.stringify(tree)}
</body>
</html>
`;
}
