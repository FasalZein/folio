import type { Element, Root as HastRoot } from "hast";
import type { MarkdownBody, Place, PlaceBox } from "./components/definition";
import type { Deck, Slide } from "./deck";
import type { FrontMatter } from "./front-matter";
import { BASE_CSS, componentCss, fontFaces, roleVariables, treeToHtml, typeRole } from "./render";
import { CHART_COLUMNS, regionsOf, STAGE, type GridBox, type Region } from "./slide-layouts";
import { ROLE_NAMES, SPACE_ROLE_NAMES, type SpaceRoleName, type TypeRoleName } from "./roles";
import { bodySizePt, lengthPt, type Style } from "./style";
import { logoDataUrl, slideCoverLogoBox } from "./logos";
import { containedBox, pictureOf } from "./picture";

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


/** Points per millimetre: a slide's size is in mm, a type size in pt. */
const PT_PER_MM = 72 / 25.4;

/**
 * The box a layout gives a component's drawing (D81), in slide body sizes:
 * the chart card of the chart layout. Other regions give none.
 */
function boxOf(slide: Slide, box: GridBox, style: Style, slideHeightMm: number): PlaceBox | undefined {
  if (slide.layout !== "chart") return undefined;
  const scale = style.roles["slide-type-scale"];
  // A slide body size in grid units: the print body size times the slide type scale.
  const remPt = bodySizePt(style);
  const bodyUnits = ((remPt * scale) / PT_PER_MM) * (STAGE.height / slideHeightMm);
  // A spacing step keeps the print body size as its rem (D73), so one slide body size is scale rem.
  const space = Object.fromEntries(SPACE_ROLE_NAMES.map((role) => [role, lengthPt(style.roles[role], remPt) / remPt / scale])) as Record<SpaceRoleName, number>;
  return { width: (box.width - CHART_COLUMNS.left - CHART_COLUMNS.gap) / bodyUnits, height: box.height / bodyUnits, space, lineHeight: style.roles.body["line-height"] };
}

/** A region's blocks, each component given its place: in a slide region, with the box of its region's drawing where the layout gives one. */
function placed(body: MarkdownBody, box: PlaceBox | undefined): MarkdownBody {
  const place: Place = box === undefined ? { inSlideRegion: true } : { inSlideRegion: true, box };
  return body.map((node) => (node.type === "folioComponent" ? { ...node, place } : node));
}

/**
 * D111: a picture in a slide region shows whole inside it. Its box is worked
 * out from the file's size, as the PowerPoint writer does
 * (src/deck-pptx-diagrams.ts), and set on the picture as shares of the region.
 */
function placedPicture(block: MarkdownBody[number], region: GridBox): MarkdownBody[number] {
  const picture = pictureOf(block);
  if (picture === undefined || block.type !== "paragraph") return block;
  const box = containedBox(picture, region);
  const share = (n: number, of: number) => `${((n / of) * 100).toFixed(4)}%`;
  const style = `left: ${share(box.x - region.x, region.width)}; top: ${share(box.y - region.y, region.height)}; width: ${share(box.width, region.width)}; height: ${share(box.height, region.height)};`;
  const img: Element = { type: "element", tagName: "img", properties: { src: picture.src, alt: picture.description, style }, children: [] };
  return { ...block, data: { ...block.data, hChildren: [img] } };
}

async function slideElement(slide: Slide, style: Style, slideHeightMm: number, html: ReturnType<typeof treeToHtml>): Promise<Element> {
  const roles = new Map<string, Region>(regionsOf(slide.layout));
  const regions: Element[] = [];
  for (const region of slide.regions) {
    const definition = roles.get(region.name);
    // parseDeck keeps only regions of the slide's layout.
    if (definition === undefined) throw new Error(`layout ${slide.layout} has no region ${region.name}`);
    const tree = (await html.run({ type: "root", children: placed(region.body.map((block) => placedPicture(block, definition.box)), boxOf(slide, definition.box, style, slideHeightMm)) })) as HastRoot;
    regions.push({
      type: "element",
      tagName: "div",
      properties: { className: ["region", `region-${definition.role}`], dataRegion: region.name, dataSourceLine: region.line, style: boxStyle(definition.box, slideHeightMm) },
      children: tree.children.filter((child): child is Element => child.type === "element"),
    });
  }
  return {
    type: "element",
    tagName: "section",
    properties: { className: ["slide", `slide-${slide.layout}`], dataSlide: slide.number, dataSourceLine: slide.line },
    children: slide.layout === "cover" ? [...regions, ...coverLogo(style, slideHeightMm)] : regions,
  };
}

/**
 * #110, D119: a kit's dark logo on the slide cover, at the top right of the
 * stage, with the kit name as its alternative text (D58). It is not a region.
 */
function coverLogo(style: Style, slideHeightMm: number): Element[] {
  const kit = style.kit;
  if (kit === undefined) return [];
  const logo = kit.logos.dark;
  return [{ type: "element", tagName: "img", properties: { className: ["slide-logo"], src: logoDataUrl(logo), alt: kit.name, style: boxStyle(slideCoverLogoBox(logo), slideHeightMm) }, children: [] }];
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

const share = (part: number, of: number) => `${((part / of) * 100).toFixed(4)}%`;

/** The chart region's width in grid units: the CSS grid of the chart layout splits it as CHART_COLUMNS does. */
const CHART_REGION_WIDTH = regionsOf("chart")[0]![1].box.width;
/** The approved slides' title measure: a title next to a label stops at 1040 of 1168 px. */
const TITLE_MEASURE = 0.89;
/** A tile grid stat row drawn as the approved bento: its fifth tile is its last. */
const BENTO = '.slide-tile-grid [data-region="tiles"] > .stat-row:has(> .stat:nth-child(5):last-child)';

// Ticket #37: the three designed layouts (styles/gulf/DESIGN.md, the approved
// slides). In a title region a label stands at the right of the title, top
// aligned (a float: it paints before the title, so the PDF text keeps the
// source order of the PowerPoint copy, T4); a title with no label takes the region's width, as the PowerPoint
// placeholder does, so the text fit check compares the same lines (D42).
// The tiles region fills its height: a card grid's rows share it, stat rows
// share it, and a stat row of five tiles is the approved bento (the first
// two rows high on 5 of 12 columns, the others 4, 3 / 3, 4). The rows keep
// their equal shares, so each tile and card, and each block, clips its content:
// content taller than its share fails the overflow check (D22), named by its
// component and region, and is never drawn under the next row.
// The chart region is the chart block in two columns (D81).
// The table slide (D108): a label stands above the title; the table sits at
// the top of its region, its rows a step taller than on a page, as on the
// approved slide; a table taller than its region fails the overflow check (D106).
const LAYOUT_CSS = `
:is(.slide-tile-grid, .slide-timeline) [data-region="title"] > .label { float: right; margin: 0 0 0 var(--space-6); }
:is(.slide-tile-grid, .slide-timeline) [data-region="title"] > .label + p { max-width: ${TITLE_MEASURE * 100}%; }
:is(.slide-tile-grid, .slide-timeline) [data-region="title"] > p { margin: 0; text-wrap: balance; }
.slide-tile-grid [data-region="tiles"] { display: flex; flex-direction: column; gap: var(--grid-gutter); }
.slide-tile-grid [data-region="tiles"] > * { flex: 1 1 0; min-height: 0; margin: 0; }
.slide-tile-grid [data-region="tiles"] > .grid { grid-auto-rows: minmax(0, 1fr); }
.slide-tile-grid [data-region="tiles"] > *, .slide-tile-grid [data-region="tiles"] > :is(.grid, .stat-row) > * { overflow: hidden; }
${BENTO} { grid-auto-flow: row; grid-auto-columns: auto; grid-template-columns: repeat(12, minmax(0, 1fr)); grid-template-rows: repeat(2, minmax(0, 1fr)); gap: var(--grid-gutter); }
${BENTO} > .stat { grid-row: auto; display: flex; flex-direction: column; padding: var(--space-6); }
${BENTO} > .stat > .stat-value { margin-top: auto; }
${BENTO} > .stat:nth-child(1) { grid-column: span 5; grid-row: span 2; }
${BENTO} > .stat:is(:nth-child(2), :nth-child(5)) { grid-column: span 4; }
${BENTO} > .stat:is(:nth-child(3), :nth-child(4)) { grid-column: span 3; }
.slide-data-table [data-region="title"] > p:not(.label) { margin: 0; text-wrap: balance; }
.slide-data-table [data-region="table"] > .data-table { margin-top: 0; }
.slide-data-table [data-region="table"] .data-table :is(th, td) { padding-top: var(--space-3); padding-bottom: var(--space-3); }
.slide-chart [data-region="chart"] { display: grid; grid-template-columns: minmax(0, ${CHART_COLUMNS.left}fr) minmax(0, ${CHART_REGION_WIDTH - CHART_COLUMNS.left - CHART_COLUMNS.gap}fr); grid-template-rows: auto auto 1fr auto; column-gap: ${share(CHART_COLUMNS.gap, CHART_REGION_WIDTH)}; }
.slide-chart [data-region="chart"] > .label { grid-column: 1; grid-row: 1; }
.slide-chart [data-region="chart"] > .bar-chart { grid-column: 1 / -1; grid-row: 1 / -1; display: grid; grid-template-columns: subgrid; grid-template-rows: subgrid; grid-template-areas: none; gap: normal; }
.slide-chart [data-region="chart"] .bar-chart-takeaway { grid-column: 1; grid-row: 2; }
.slide-chart [data-region="chart"] .bar-chart-tiles { grid-column: 1; grid-row: 4; }
.slide-chart [data-region="chart"] .bar-chart-card { grid-column: 2; grid-row: 1 / -1; align-self: stretch; }
`;

// The slide fills the page; the regions sit on it, and each clips its content
// so that the overflow build check names the region that is too full.
// D73: rem keeps the print body size, so spacing steps, radius and line
// weight given in rem do not scale with the type.
const DECK_CSS = `
html { font-size: calc(var(--body-size) / var(--slide-type-scale)); }
.slide { position: relative; box-sizing: border-box; overflow: visible; background: var(--paper); }
.slide + .slide { break-before: page; }
.region { position: absolute; overflow: hidden; }
.slide-logo { position: absolute; display: block; }
.region > :last-child { margin-bottom: 0; }
.region > figure { margin: 0; }
.region > figure > img { position: absolute; }
${REGION_ROLES.map((role) => `.region-${role}, .region-${role} h1, .region-${role} h2, .region-${role} h3 { ${typeRole(role)} }`).join("\n")}
${LAYOUT_CSS}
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
  const html = treeToHtml(style);
  const tree: HastRoot = { type: "root", children: await Promise.all(deck.slides.map((slide) => slideElement(slide, style, frontMatter.type.pageSize.heightMm, html))) };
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
${html.stringify(tree)}
</body>
</html>
`;
}
