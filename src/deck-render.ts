import type { Element, Root as HastRoot } from "hast";
import type { Deck, Slide } from "./deck";
import type { FrontMatter } from "./front-matter";
import { BASE_CSS, componentCss, fontFaces, roleVariables, treeToHtml, typeRole } from "./render";
import { regionsOf, STAGE, type GridBox, type Region, type TypeRoleName } from "./slide-layouts";
import type { Style } from "./style";

// The HTML renderer of a deck (D13): each slide is one page of the document
// type's page size, and each filled region is a box placed on the slide grid
// by the layout data in src/slide-layouts.ts. D14: the styling here names
// roles only; the boxes are layout data, written as shares of the stage.
// Speaker notes are left out: they are plain data for the PowerPoint renderer.
// Deck page furniture: none yet (ticket #16).

/** A grid box as CSS: shares of the slide, so the box follows the page size. */
function boxStyle(box: GridBox): string {
  const share = (n: number, of: number) => `${((n / of) * 100).toFixed(4)}%`;
  return `left: ${share(box.x, STAGE.width)}; top: ${share(box.y, STAGE.height)}; width: ${share(box.width, STAGE.width)}; height: ${share(box.height, STAGE.height)};`;
}

async function slideElement(slide: Slide): Promise<Element> {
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
      properties: { className: ["region", `region-${definition.role}`], dataRegion: region.name, dataSourceLine: region.line, style: boxStyle(definition.box) },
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

// The slide fills the page; the regions sit on it, and each clips its content
// so that the overflow build check names the region that is too full.
const DECK_CSS = `
.slide { position: relative; box-sizing: border-box; overflow: visible; background: var(--paper); }
.slide + .slide { break-before: page; }
.region { position: absolute; overflow: hidden; }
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
  const tree: HastRoot = { type: "root", children: await Promise.all(deck.slides.map(slideElement)) };
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
${fontFaces(style)}
${roleVariables(style)}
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
