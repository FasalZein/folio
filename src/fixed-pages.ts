import { chromium, type Page } from "playwright";
import { COVER_CLASS } from "./components/cover";
import { CHART_ATTRIBUTE } from "./chart-text";
import { DIAGRAM_ATTRIBUTE, DIAGRAM_DRAWING_ATTRIBUTE, DIAGRAM_LABEL_CLASS } from "./diagram";
import { FIT_BOX_ATTRIBUTE, FLOW_LAYOUT_ATTRIBUTE, FLOW_LINE_ATTRIBUTE } from "./flow-diagram";
import { measureInChrome } from "./chrome-measure";
import { loadDocument } from "./offline-page";
import { ROLES } from "./roles";
import type { DocumentType } from "./document-types";
import { COMPONENT_ATTRIBUTE, REGION_ATTRIBUTE, SLIDE_ATTRIBUTE, SOURCE_LINE_ATTRIBUTE } from "./source-marks";
import type { Style } from "./style";

// D22, T3: a fixed page that overflows fails the build. This module measures
// each fixed page in headless Chrome after the document's fonts have loaded,
// and finds the first content that passes the page's content area (inside the
// page margins) or is clipped. The overflow and page count build checks
// (src/build-checks.ts) read the result.

/** Where content leaves its page: past one margin, or cut off by a box that clips it. */
export type OverflowEdge = "top" | "right" | "bottom" | "left" | "clipped";

/**
 * The first content that overflows a fixed page, in words an author can act
 * on: what it is ("heading", "paragraph", or component "callout"), its source
 * line, the component it sits in, and by how many millimetres it overflows.
 */
export type Overflow = {
  what: string;
  line: number | undefined;
  inComponent: { name: string; line: number | undefined } | undefined;
  /** The slide region it sits in, for content inside a deck region. */
  inRegion: { name: string; line: number | undefined } | undefined;
  edge: OverflowEdge;
  byMm: number;
};

/** One measured fixed page, with the source line of its page root (a deck slide has one). */
export type FixedPage = {
  line: number | undefined;
  overflow: Overflow | undefined;
  /** D42: on a slide, the number of text lines in each region, by region name. */
  regionLines?: Record<string, number>;
};

/** What an author calls one fixed page: a page, or a slide of a deck. */
export type FixedPageUnit = "page" | "slide";

/**
 * D66: the smallest text of one drawn diagram, when it is smaller than the
 * style's smallest type role: the component, its source line, the words, and
 * both sizes in CSS pixels.
 */
export type SmallDiagramText = { file: string; component: string; line: number | undefined; text: string; sizePx: number; smallestRole: string; smallestPx: number };

/**
 * T3, D22: one diagram text that does not fit its place: a text box that
 * runs past the diagram's content box, or a grid label wider than the grid
 * cells it labels. The reason is the rest of the sentence after the text.
 */
export type DiagramMisfit = { file: string; component: string; line: number | undefined; text: string; reason: string };

/**
 * D129: a flow diagram on a page that is taller than the page content height
 * with its node text at the smallest type role: the component, the source
 * line of its flow field, the role, its height there and the room the page
 * gives it, in millimetres.
 */
export type TallDiagram = { file: string; component: string; line: number | undefined; smallestRole: string; neededMm: number; availableMm: number };

/**
 * T3, D22, #60: one text wider than the box it sits in: a tile, a card, a
 * table cell. where names the component (`component "stat-row"`) or the
 * table cell; line is its source line; byMm is how far the text runs past
 * edge: the content edge of its box (inside the padding) or, in a flow
 * document, the page margin. The text keeps the size of its role: the build fails.
 * D106: a table wider than its column gives one misfit, its cell text that runs
 * furthest past the margin; otherCells counts the other cells past it.
 */
export type BoxMisfit = { file: string; where: string; line: number | undefined; text: string; edge: "padding" | "left margin" | "right margin"; byMm: number; otherCells?: number };

/** What the build checks know about the page layout: flow pages are not measured. */
/** A flow document is not measured, except its fixed full pages (D22): the cover (#31). */
/** Every document's diagrams are measured for their text size (D66); absent when it has none. */
/** Every document's components and table cells are measured for text wider than its box (#60). */
export type PageLayout = ({ model: "flow"; pages: FixedPage[] } | { model: "fixed"; unit: FixedPageUnit; pages: FixedPage[] }) & { diagramText?: SmallDiagramText[]; diagramFit?: DiagramMisfit[]; diagramHeight?: TallDiagram[]; boxFit?: BoxMisfit[] };

/**
 * The fixed pages of a document: every element that matches pageRoots holds
 * the content of one page, and each page's content area is width x height
 * (CSS lengths).
 */
export type FixedPageFrame = { pageRoots: string; width: string; height: string };

// The parts of the page's DOM that the measuring code below uses. The project
// compiles without the DOM library, and this code runs in Chrome.
type Box = { top: number; right: number; bottom: number; left: number; width: number; height: number };
type DomText = { nodeType: number };
type DomElement = {
  tagName: string;
  nodeType: number;
  childNodes: Iterable<DomElement | DomText>;
  parentElement: DomElement | null;
  scrollWidth: number;
  scrollHeight: number;
  clientWidth: number;
  clientHeight: number;
  offsetHeight: number;
  style: { cssText: string };
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  getBoundingClientRect(): Box;
  querySelectorAll(selector: string): Iterable<DomElement>;
  closest(selector: string): DomElement | null;
  contains(other: DomElement): boolean;
  appendChild(child: DomElement): void;
  remove(): void;
};
type BrowserGlobals = {
  document: {
    body: DomElement;
    documentElement: DomElement;
    fonts: { ready: Promise<unknown> };
    createElement(tag: "div"): DomElement;
    createRange(): { selectNodeContents(node: DomText): void; getClientRects(): Iterable<Box> };
    querySelectorAll(selector: string): Iterable<DomElement>;
  };
  getComputedStyle(el: DomElement): { overflowX: string; overflowY: string };
};

// The one-pager is one fixed page: the whole document body. A deck gives each
// slide its own page root (src/deck-render.ts).
const ONE_PAGE_ROOT = "body";
const SLIDE_ROOTS = `[${SLIDE_ATTRIBUTE}]`;
// A flow document measures only its cover pages.
const COVER_ROOTS = `.${COVER_CLASS}`;

// What an author calls the HTML that a Markdown node becomes. Inline nodes
// (emphasis, links) are left out: their paragraph is named instead.
const BLOCK_NAMES: Record<string, string> = {
  H1: "heading",
  H2: "heading",
  H3: "heading",
  H4: "heading",
  H5: "heading",
  H6: "heading",
  P: "paragraph",
  UL: "list",
  OL: "list",
  LI: "list item",
  TABLE: "table",
  TR: "table row",
  TH: "table cell",
  TD: "table cell",
  BLOCKQUOTE: "quote",
  PRE: "code block",
  HR: "rule",
  FIGURE: "picture",
  IMG: "picture",
};

/**
 * The layout of a fixed-page document, measured page by page in the layout
 * that print uses, and the text size of every diagram (D66). file is the
 * source path, for the diagram text problems. A flow document is not measured (D22: Chrome breaks its
 * pages).
 */
/**
 * The content area print lays a page out in, as CSS lengths: the page inside
 * its margins, or the whole slide (a deck page has no margins). The page
 * geometry roles are CSS lengths, so Chrome works out the area. The overflow
 * measure (measureLayout) and the contrast measure (src/print.ts) both lay the
 * page out at this width.
 */
export function contentArea(type: DocumentType, style: Style): { width: string; height: string } {
  const r = style.roles;
  const { widthMm, heightMm } = type.pageSize;
  if (type.name === "deck") return { width: `${widthMm}mm`, height: `${heightMm}mm` };
  return { width: `calc(${widthMm}mm - ${r["page-margin-left"]} - ${r["page-margin-right"]})`, height: `calc(${heightMm}mm - ${r["page-margin-top"]} - ${r["page-margin-bottom"]})` };
}

export async function measureLayout(html: string, type: DocumentType, style: Style, file: string): Promise<PageLayout> {
  const flow = type.pageModel === "flow";
  // A flow document with no cover, no diagram, no chart, no other component and no table has nothing to measure: no Chrome launch.
  const measured = [`class="${COVER_CLASS}"`, `${DIAGRAM_ATTRIBUTE}=`, `${CHART_ATTRIBUTE}=`, `${COMPONENT_ATTRIBUTE}=`, "<td", "<th"];
  if (flow && !measured.some((mark) => html.includes(mark))) return { model: "flow", pages: [] };
  const deck = type.name === "deck";
  const { width, height } = contentArea(type, style);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.emulateMedia({ media: "print" });
    const checkRequests = await loadDocument(page, html);
    // Print lays the page out at the content area's width; the screen at the
    // viewport's. A scrollbar would take width from the layout.
    await page.addStyleTag({ content: `html { width: ${width}; scrollbar-width: none; }` });
    // A diagram places its node names when its width changes (src/diagram.ts
    // PLACE_NAMES, on resize); the new html width fires no resize event, so
    // send one: the names are then placed at the printed width, as in the PDF.
    // Stryker disable next-line all: the evaluate function runs in Chrome, which lacks Stryker's mutant switch.
    await page.evaluate(() => (globalThis as unknown as EventTarget).dispatchEvent(new Event("resize")));
    const pages = await measureFixedPages(page, { pageRoots: flow ? COVER_ROOTS : deck ? SLIDE_ROOTS : ONE_PAGE_ROOT, width, height });
    const diagramText = (await measureDiagramText(page)).map((small) => ({ ...small, file }));
    const diagramFit = (await measureDiagramFit(page)).map((misfit) => ({ ...misfit, file }));
    const boxFit = (await measureBoxFit(page, flow)).map((misfit) => ({ ...misfit, file }));
    // A deck has no page height: its diagrams fill their slide regions (D66).
    const diagramHeight = deck ? [] : (await measureDiagramHeight(page)).map((tall) => ({ ...tall, file }));
    checkRequests();
    if (flow) return { model: "flow", pages, diagramText, diagramFit, diagramHeight, boxFit };
    return { model: "fixed", unit: deck ? "slide" : "page", pages, diagramText, diagramFit, diagramHeight, boxFit };
  } finally {
    await browser.close();
  }
}

/** The roots of drawn diagrams and charts (D66: the diagram text and fit checks read both). */
const DRAWN_ROOTS = `[${DIAGRAM_ATTRIBUTE}], [${CHART_ATTRIBUTE}]`;

/** The flow diagrams on a page, outside a slide region (D129). */
const FLOW_ROOTS = `[${DIAGRAM_ATTRIBUTE}][${FLOW_LAYOUT_ATTRIBUTE}]:not([${REGION_ATTRIBUTE}] *)`;

const TYPE_ROLES = Object.entries(ROLES)
  .filter(([, kind]) => kind === "type")
  .map(([role]) => role);

/**
 * D66: the smallest text of each diagram on a loaded Chrome page, for each
 * diagram whose text is smaller than the smallest type role. The role sizes
 * are read in the diagram's place, so a deck reads its slide sizes (D73).
 * Call it after measureFixedPages, which waits for the fonts.
 */
async function measureDiagramText(page: Page): Promise<Omit<SmallDiagramText, "file">[]> {
  // Stryker disable all: this function runs in Chrome, which lacks Stryker's mutant switch.
  return measureInChrome(
    page,
    (kit, { diagrams, componentAttribute, typeRoles }) => {
      type El = { nodeType: number; textContent: string | null; parentElement: El | null; childNodes: Iterable<El>; style: { cssText: string }; getAttribute(name: string): string | null; closest(selector: string): El | null; appendChild(child: El): void; remove(): void; querySelectorAll(selector: string): Iterable<El>; getScreenCTM?: () => { a: number; b: number } | null };
      const { document, getComputedStyle } = globalThis as unknown as { document: { querySelectorAll(selector: string): Iterable<El>; createElement(tag: "span"): El }; getComputedStyle(el: El): { fontSize: string } };
      // Sub-pixel rounding of a computed size is not a smaller size.
      const TOLERANCE_PX = 0.01;
      const found: Omit<SmallDiagramText, "file">[] = [];
      for (const diagram of document.querySelectorAll(diagrams)) {
        const sizes = typeRoles.map((role) => {
          const probe = document.createElement("span");
          probe.style.cssText = `font-size: var(--${role}-size);`;
          diagram.appendChild(probe);
          const px = parseFloat(getComputedStyle(probe).fontSize);
          probe.remove();
          return { role, px };
        });
        const smallest = sizes.reduce((a, b) => (b.px < a.px ? b : a));
        let worst: { text: string; px: number } | undefined;
        // The diagram's script (src/diagram.ts) is not text on the page.
        for (const el of [diagram, ...diagram.querySelectorAll("*:not(script)")]) {
          for (const node of el.childNodes) {
            const text = node.nodeType === kit.TEXT_NODE ? (node.textContent ?? "").trim() : "";
            if (text === "") continue;
            // SVG text (a chart's plot) prints at its font size times the SVG's scale.
            const ctm = el.getScreenCTM?.();
            const px = parseFloat(getComputedStyle(el).fontSize) * (ctm ? Math.hypot(ctm.a, ctm.b) : 1);
            if (worst === undefined || px < worst.px) worst = { text, px };
          }
        }
        if (worst === undefined || worst.px >= smallest.px - TOLERANCE_PX) continue;
        const component = diagram.closest(`[${componentAttribute}]`);
        found.push({ component: component?.getAttribute(componentAttribute) ?? "diagram", line: kit.sourceLine(component), text: worst.text, sizePx: worst.px, smallestRole: smallest.role, smallestPx: smallest.px });
      }
      return found;
    },
    { diagrams: DRAWN_ROOTS, componentAttribute: COMPONENT_ATTRIBUTE, typeRoles: TYPE_ROLES },
  );
  // Stryker restore all
}

/**
 * D129: the flow diagrams on a page that are taller than the room a page
 * gives them: the page content height (--page-content-height,
 * src/render.ts), and in a card that height less the card's padding, border
 * and other blocks. The drawing shrinks to that
 * height (src/flow-diagram.ts FLOW_DIAGRAM_CSS) but its node text no further
 * than the smallest type role, so a diagram that is still taller would be
 * split over pages. The line is its flow field's (FLOW_LINE_ATTRIBUTE), else
 * its block's. Call it after measureFixedPages, which waits for the fonts.
 */
async function measureDiagramHeight(page: Page): Promise<Omit<TallDiagram, "file">[]> {
  // Stryker disable all: this function runs in Chrome, which lacks Stryker's mutant switch.
  return measureInChrome(
    page,
    (kit, { diagrams, componentAttribute, flowLineAttribute, typeRoles, card }) => {
      type El = { firstElementChild: El | null; lastElementChild: El | null; parentElement: El | null; style: { cssText: string }; getAttribute(name: string): string | null; closest(selector: string): El | null; matches(selector: string): boolean; appendChild(child: El): void; remove(): void; getBoundingClientRect(): { top: number; bottom: number; height: number } };
      type Style = { paddingTop: string; paddingBottom: string; borderTopWidth: string; borderBottomWidth: string };
      const { document, getComputedStyle } = globalThis as unknown as { document: { querySelectorAll(selector: string): Iterable<El>; createElement(tag: "div"): El }; getComputedStyle(el: El): Style };
      /** The height a card's padding, border and blocks other than the diagram take: their blocks run from its first child's top to its last child's bottom. */
      const cardOther = (holder: El, diagram: El) => {
        const style = getComputedStyle(holder);
        const edges = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) + parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
        const first = holder.firstElementChild ?? diagram;
        const last = holder.lastElementChild ?? diagram;
        return edges + last.getBoundingClientRect().bottom - first.getBoundingClientRect().top - diagram.getBoundingClientRect().height;
      };
      /** A CSS length in px, read in the diagram's place (as a box height, so a role size reads too). */
      const lengthPx = (diagram: El, length: string) => {
        const el = document.createElement("div");
        el.style.cssText = `position: absolute; visibility: hidden; height: ${length};`;
        diagram.appendChild(el);
        const px = el.getBoundingClientRect().height;
        el.remove();
        return px;
      };
      const found: Omit<TallDiagram, "file">[] = [];
      for (const diagram of document.querySelectorAll(diagrams)) {
        const stage = diagram.firstElementChild;
        if (stage === null) continue;
        const holder = diagram.parentElement;
        const available = lengthPx(diagram, "var(--page-content-height)") - (holder !== null && holder.matches(card) ? cardOther(holder, diagram) : 0);
        const needed = stage.getBoundingClientRect().height;
        if (available <= 0 || needed - available <= kit.SUBPIXEL_PX) continue;
        const smallest = typeRoles.map((role) => ({ role, px: lengthPx(diagram, `var(--${role}-size)`) })).reduce((a, b) => (b.px < a.px ? b : a));
        const component = diagram.closest(`[${componentAttribute}]`);
        const flowLine = Number(diagram.getAttribute(flowLineAttribute));
        found.push({ component: component?.getAttribute(componentAttribute) ?? "diagram", line: Number.isInteger(flowLine) && flowLine > 0 ? flowLine : kit.sourceLine(component), smallestRole: smallest.role, neededMm: needed / kit.PX_PER_MM, availableMm: available / kit.PX_PER_MM });
      }
      return found;
    },
    { diagrams: FLOW_ROOTS, componentAttribute: COMPONENT_ATTRIBUTE, flowLineAttribute: FLOW_LINE_ATTRIBUTE, typeRoles: TYPE_ROLES, card: ".card" },
  );
  // Stryker restore all
}

/**
 * T3, D22, D66: the diagram texts that do not fit their place, measured in
 * the layout that print uses (the page is as wide as its printed column).
 * A text box past the diagram's content box would make Chrome shrink the
 * whole printed page to fit, under every type role, and still cut the text;
 * a grid label wider than its cells runs into the next label; a text that
 * runs into a circle the diagram marks (#86: the nested arcs' outer ring,
 * its stroke included; not the square around it) is hidden by it. Vertical fit
 * in a deck region is the overflow check's. Call it after measureFixedPages,
 * which waits for the fonts (and so for the diagram's name placement).
 */
async function measureDiagramFit(page: Page): Promise<Omit<DiagramMisfit, "file">[]> {
  // Stryker disable all: this function runs in Chrome, which lacks Stryker's mutant switch.
  return measureInChrome(
    page,
    (kit, { diagrams, componentAttribute, labelClass, drawingAttribute }) => {
      type Rect = { left: number; right: number; top: number; bottom: number; width: number };
      type Matrix = { a: number; b: number; c: number; d: number; e: number; f: number };
      type El = { nodeType: number; textContent: string | null; childNodes: Iterable<El>; classList: { contains(name: string): boolean }; getAttribute(name: string): string | null; closest(selector: string): El | null; querySelectorAll(selector: string): Iterable<El>; getBoundingClientRect(): Rect; getScreenCTM?: () => Matrix | null };
      const { document, getComputedStyle } = globalThis as unknown as {
        document: { querySelectorAll(selector: string): Iterable<El>; createRange(): { selectNodeContents(node: El): void; getBoundingClientRect(): Rect } };
        getComputedStyle(el: El): { paddingLeft: string; paddingRight: string; strokeWidth: string };
      };
      const range = document.createRange();
      const found: Omit<DiagramMisfit, "file">[] = [];
      for (const diagram of document.querySelectorAll(diagrams)) {
        const component = diagram.closest(`[${componentAttribute}]`);
        const where = { component: component?.getAttribute(componentAttribute) ?? "diagram", line: kit.sourceLine(component) };
        const box = diagram.getBoundingClientRect();
        const style = getComputedStyle(diagram);
        const start = box.left + parseFloat(style.paddingLeft);
        const end = box.right - parseFloat(style.paddingRight);
        // Labels that are too wide repeat along the grid: one problem names the first and the count.
        const wideLabels: { text: string; width: number; cell: number }[] = [];
        // Texts under a drawing are often every row beside it: one problem names the first and the count, too.
        const underTexts: { text: string; width: number; name: string }[] = [];
        // Each marked circle on the page: its centre and its outer radius (half the stroke past the radius), through the SVG's scale.
        const drawings = [...diagram.querySelectorAll(`[${drawingAttribute}]`)].map((el) => {
          const m = el.getScreenCTM?.() ?? { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
          const [cx, cy, r] = ["cx", "cy", "r"].map((name) => parseFloat(el.getAttribute(name) ?? "0")) as [number, number, number];
          const scale = Math.hypot(m.a, m.b);
          return { name: el.getAttribute(drawingAttribute) ?? "drawing", x: m.a * cx + m.c * cy + m.e, y: m.b * cx + m.d * cy + m.f, radius: (r + parseFloat(getComputedStyle(el).strokeWidth) / 2) * scale };
        });
        /**
         * The widest run of a text box into a marked circle, when it passes the
         * tolerance: the box's width inside the circle's chord at the box line
         * nearest the centre (the widest chord the box meets).
         */
        const under = (ink: Rect) =>
          drawings
            .map((d) => {
              const dy = Math.max(ink.top - d.y, 0, d.y - ink.bottom);
              const half = Math.sqrt(Math.max(d.radius ** 2 - dy ** 2, 0));
              return { name: d.name, width: dy >= d.radius ? 0 : Math.min(ink.right, d.x + half) - Math.max(ink.left, d.x - half) };
            })
            .filter((o) => o.width > kit.SUBPIXEL_PX)
            .sort((a, b) => b.width - a.width)[0];
        // The diagram's script (src/diagram.ts) is not text on the page.
        for (const el of diagram.querySelectorAll("*:not(script)")) {
          for (const node of el.childNodes) {
            const text = node.nodeType === kit.TEXT_NODE ? (node.textContent ?? "").trim() : "";
            if (text === "") continue;
            range.selectNodeContents(node);
            const ink = range.getBoundingClientRect();
            // #35: a chart's SVG clips what passes its drawing, inside the figure's padding.
            const drawing = el.closest("svg")?.getBoundingClientRect();
            const clipped = drawing === undefined ? 0 : Math.max(drawing.left - ink.left, ink.right - drawing.right, drawing.top - ink.top, ink.bottom - drawing.bottom);
            const past = Math.max(start - ink.left, ink.right - end);
            const overlap = under(ink);
            if (clipped > kit.SUBPIXEL_PX) found.push({ ...where, text, reason: `runs ${clipped.toFixed(1)} px past the edge of its drawing; give it a shorter text or the chart more room` });
            else if (past > kit.SUBPIXEL_PX) found.push({ ...where, text, reason: `runs ${past.toFixed(1)} px past the diagram's edge; give it a shorter text or the diagram more room` });
            else if (overlap !== undefined) underTexts.push({ text, ...overlap });
            else if (el.classList.contains(labelClass) && ink.width > el.getBoundingClientRect().width + kit.SUBPIXEL_PX) wideLabels.push({ text, width: ink.width, cell: el.getBoundingClientRect().width });
          }
        }
        const hidden = underTexts[0];
        if (hidden !== undefined) {
          const more = underTexts.length > 1 ? ` (and ${underTexts.length - 1} more texts)` : "";
          found.push({ ...where, text: hidden.text, reason: `runs ${hidden.width.toFixed(1)} px under the ${hidden.name}${more}; give the diagram more room or shorter texts` });
        }
        const first = wideLabels[0];
        if (first !== undefined) {
          const more = wideLabels.length > 1 ? ` (and ${wideLabels.length - 1} more labels)` : "";
          found.push({ ...where, text: first.text, reason: `is ${first.width.toFixed(1)} px wide, wider than its ${first.cell.toFixed(1)} px on the grid${more}; give the diagram fewer columns or more room` });
        }
      }
      return found;
    },
    { diagrams: DRAWN_ROOTS, componentAttribute: COMPONENT_ATTRIBUTE, labelClass: DIAGRAM_LABEL_CLASS, drawingAttribute: DIAGRAM_DRAWING_ATTRIBUTE },
  );
  // Stryker restore all
}

/**
 * T3, D22, #60: the texts in a component or a table cell that are wider than
 * the box they sit in (a tile, a card, a cell), on every document type. A
 * text's box is its closest ancestor that is not an inline box; a word with
 * no break point (such as "1,248,200") runs past the box's content edge. The
 * text keeps its role size: the check reports and does not shrink. The text
 * of drawn diagrams and charts is measureDiagramFit's, except the text of a
 * flow diagram node, which is checked against its node (FIT_BOX_ATTRIBUTE). A box that grows to
 * fit its text (a flex item with min-width auto, such as a plain stat) holds
 * it, and passes the page content edge instead: measureFixedPages finds that
 * on fixed pages; in a flow document (flow true) this function compares the
 * text with the page's content column, outside the cover pages. The text of
 * a table cell is compared with the column on every document type. Call it
 * after measureFixedPages, which waits for the fonts.
 */
async function measureBoxFit(page: Page, flow: boolean): Promise<Omit<BoxMisfit, "file">[]> {
  // Stryker disable all: this function runs in Chrome, which lacks Stryker's mutant switch.
  return measureInChrome(
    page,
    (kit, { drawn, componentAttribute, flow, cover, fitBoxAttribute }) => {
      type Rect = { left: number; right: number; width: number };
      type El = { nodeType: number; tagName: string; textContent: string | null; childNodes: Iterable<El>; parentElement: El | null; getAttribute(name: string): string | null; closest(selector: string): El | null; getBoundingClientRect(): Rect };
      const { document, getComputedStyle } = globalThis as unknown as {
        document: { querySelectorAll(selector: string): Iterable<El>; createRange(): { selectNodeContents(node: El): void; getBoundingClientRect(): Rect } };
        getComputedStyle(el: El): { display: string; paddingLeft: string; paddingRight: string; borderLeftWidth: string; borderRightWidth: string };
      };
      const range = document.createRange();
      // The printed column: the html element is as wide as the page's content area (measureLayout).
      const column = (document as unknown as { documentElement: El }).documentElement.getBoundingClientRect();
      const found: Omit<BoxMisfit, "file">[] = [];
      // One margin problem per owner: when one value passes the margin, the texts after it in its row do too.
      const pastMargin = new Set<El>();
      // D106: one margin problem per table: the cell text that runs furthest past, and how many other cells do too.
      const pastTables = new Map<El, Omit<BoxMisfit, "file"> & { otherCells: number }>();
      for (const el of document.querySelectorAll(`[${componentAttribute}], [${componentAttribute}] *, td, th, td *, th *`)) {
        // A drawn diagram's text is measureDiagramFit's, except the text of a box marked as its fit box (a flow diagram node): that text is checked against its box here.
        const fitBox = el.closest(drawn) === null ? null : el.closest(`[${fitBoxAttribute}]`);
        if ((el.closest(drawn) !== null && fitBox === null) || el.closest("svg") !== null || ["SCRIPT", "STYLE"].includes(el.tagName)) continue;
        // The closest box that holds the text's lines: an inline element is part of its parent's line.
        let box: El = fitBox ?? el;
        while (fitBox === null && ["inline", "contents"].includes(getComputedStyle(box).display) && box.parentElement !== null) box = box.parentElement;
        const style = getComputedStyle(box);
        const edges = box.getBoundingClientRect();
        const start = edges.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft);
        const end = edges.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight);
        for (const node of el.childNodes) {
          const text = node.nodeType === kit.TEXT_NODE ? (node.textContent ?? "").trim() : "";
          if (text === "") continue;
          range.selectNodeContents(node);
          const ink = range.getBoundingClientRect();
          const pastBox = Math.max(start - ink.left, ink.right - end);
          // A table cell grows to fit its text and pushes its table past the page edge (D106), on fixed pages too: compare its text with the column, so the problem names the text.
          const againstColumn = el.closest(cover) === null && (flow || el.closest("td, th") !== null);
          const pastLeft = againstColumn ? column.left - ink.left : 0;
          const pastRight = againstColumn ? ink.right - column.right : 0;
          const [edge, past] = pastRight > kit.SUBPIXEL_PX ? (["right margin", pastRight] as const) : pastLeft > kit.SUBPIXEL_PX ? (["left margin", pastLeft] as const) : (["padding", pastBox] as const);
          if (ink.width === 0 || past <= kit.SUBPIXEL_PX) continue;
          // The closer of the two names the text: a table in a card names its cell.
          const owner = el.closest(`[${componentAttribute}], td, th`);
          if (edge !== "padding" && owner !== null) {
            if (pastMargin.has(owner)) continue;
            pastMargin.add(owner);
          }
          const component = owner?.getAttribute(componentAttribute);
          const misfit = { where: component === null || component === undefined ? "table cell" : `component "${component}"`, line: kit.sourceLine(owner), text, edge, byMm: past / kit.PX_PER_MM };
          const table = edge !== "padding" && owner !== null && ["TD", "TH"].includes(owner.tagName) ? owner.closest("table") : null;
          if (table === null) {
            found.push(misfit);
            continue;
          }
          const furthest = pastTables.get(table);
          if (furthest === undefined) pastTables.set(table, { ...misfit, otherCells: 0 });
          else pastTables.set(table, misfit.byMm > furthest.byMm ? { ...misfit, otherCells: furthest.otherCells + 1 } : { ...furthest, otherCells: furthest.otherCells + 1 });
        }
      }
      return [...found, ...pastTables.values()];
    },
    { drawn: DRAWN_ROOTS, componentAttribute: COMPONENT_ATTRIBUTE, flow, cover: COVER_ROOTS, fitBoxAttribute: FIT_BOX_ATTRIBUTE },
  );
  // Stryker restore all
}

/**
 * Measures every fixed page of a loaded Chrome page, once the fonts that its
 * layout uses have loaded: a font that arrives late changes line breaks, so a
 * measurement before it would be wrong.
 */
export async function measureFixedPages(page: Page, frame: FixedPageFrame): Promise<FixedPage[]> {
  // Stryker disable all: this function runs in Chrome, which lacks Stryker's mutant switch.
  return measureInChrome(
    page,
    async (kit, { frame, blockNames, lineAttribute, componentAttribute, regionAttribute }) => {
      const { document, getComputedStyle } = globalThis as unknown as BrowserGlobals;
      // Reading the layout makes Chrome start loading the fonts it uses; ready
      // then waits for them, and for the layout they give.
      void document.body.offsetHeight;
      await document.fonts.ready;

      const lengthPx = (length: string, axis: "width" | "height") => {
        const probe = document.createElement("div");
        probe.style.cssText = `position: absolute; visibility: hidden; ${axis}: ${length};`;
        document.documentElement.appendChild(probe);
        const px = probe.getBoundingClientRect()[axis];
        probe.remove();
        return px;
      };
      const frameWidth = lengthPx(frame.width, "width");
      const frameHeight = lengthPx(frame.height, "height");

      // D42: the text lines of a region: the distinct tops of the line boxes of its text.
      const LINE_TOLERANCE_PX = 2;
      const linesOf = (region: DomElement) => {
        const tops: number[] = [];
        const range = document.createRange();
        for (const el of [region, ...region.querySelectorAll("*")]) {
          for (const node of el.childNodes) {
            if (node.nodeType !== kit.TEXT_NODE) continue;
            range.selectNodeContents(node);
            for (const rect of range.getClientRects()) {
              if (rect.width > 0 && !tops.some((top) => Math.abs(top - rect.top) <= LINE_TOLERANCE_PX)) tops.push(rect.top);
            }
          }
        }
        return tops.length;
      };

      const nameOf = (el: DomElement) => {
        const component = el.getAttribute(componentAttribute);
        if (component !== null) return `component "${component}"`;
        const region = el.getAttribute(regionAttribute);
        return region === null ? blockNames[el.tagName] : `region "${region}"`;
      };

      return [...document.querySelectorAll(frame.pageRoots)].map((root) => {
        // A first child's top margin collapses through the body, so the body's
        // page starts at the top of the document.
        const origin = (root === document.body ? document.documentElement : root).getBoundingClientRect();
        type Found = { el: DomElement; edge: "top" | "right" | "bottom" | "left" | "clipped"; px: number };
        const found: Found[] = [];
        for (const el of root.querySelectorAll("*")) {
          const named = el.hasAttribute(lineAttribute) && nameOf(el) !== undefined;
          const box = el.getBoundingClientRect();
          const past: Found[] = [
            { el, edge: "top", px: origin.top - box.top },
            { el, edge: "right", px: box.right - origin.left - frameWidth },
            { el, edge: "bottom", px: box.bottom - origin.top - frameHeight },
            { el, edge: "left", px: origin.left - box.left },
          ];
          const style = getComputedStyle(el);
          if (style.overflowX !== "visible") past.push({ el, edge: "clipped", px: el.scrollWidth - el.clientWidth });
          if (style.overflowY !== "visible") past.push({ el, edge: "clipped", px: el.scrollHeight - el.clientHeight });
          const worst = past.reduce((a, b) => (b.px > a.px ? b : a));
          if (worst.px <= kit.SUBPIXEL_PX || (box.width === 0 && box.height === 0)) continue;
          if (named) {
            found.push(worst);
          } else if (worst.edge === "clipped" || ((worst.edge === "left" || worst.edge === "right") && el.parentElement?.closest("svg") == null)) {
            // A box with no source name clips, or passes a side of the page
            // (a plain stat that grew to fit its value, #60): name the content it belongs to.
            // Inside an SVG the drawing clips its shapes at its own edge (a chart's
            // series callout starts left of the plot); text cut there is measureDiagramFit's.
            const owner = el.closest(`[${lineAttribute}]`);
            if (owner !== null && root.contains(owner) && nameOf(owner) !== undefined) found.push({ ...worst, el: owner });
          }
        }
        // The first overflowing content, in source order, that holds no other
        // overflowing content: a list item, not its list.
        const first = found.find((f) => !found.some((g) => g.el !== f.el && f.el.contains(g.el)));
        const line = root === document.body ? undefined : kit.sourceLine(root);
        const regionLines: Record<string, number> = {};
        for (const region of root.querySelectorAll(`[${regionAttribute}]`)) regionLines[region.getAttribute(regionAttribute) ?? ""] = linesOf(region);
        // Only a slide has regions.
        const lines = Object.keys(regionLines).length === 0 ? {} : { regionLines };
        if (first === undefined) return { line, overflow: undefined, ...lines };
        const component = first.el.parentElement?.closest(`[${componentAttribute}]`);
        const region = first.el.parentElement?.closest(`[${regionAttribute}]`);
        return {
          line,
          overflow: {
            what: nameOf(first.el) ?? first.el.tagName.toLowerCase(),
            line: kit.sourceLine(first.el),
            inComponent: component === null || component === undefined ? undefined : { name: component.getAttribute(componentAttribute) ?? "", line: kit.sourceLine(component) },
            inRegion: region === null || region === undefined ? undefined : { name: region.getAttribute(regionAttribute) ?? "", line: kit.sourceLine(region) },
            edge: first.edge,
            byMm: first.px / kit.PX_PER_MM,
          },
          ...lines,
        };
      });
    },
    { frame, blockNames: BLOCK_NAMES, lineAttribute: SOURCE_LINE_ATTRIBUTE, componentAttribute: COMPONENT_ATTRIBUTE, regionAttribute: REGION_ATTRIBUTE },
  );
  // Stryker restore all
}
