import { chromium, type Page } from "playwright";
import type { DocumentType } from "./document-types";
import { COMPONENT_ATTRIBUTE, SOURCE_LINE_ATTRIBUTE } from "./source-marks";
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
  edge: OverflowEdge;
  byMm: number;
};

/** One measured fixed page. */
export type FixedPage = { overflow: Overflow | undefined };

/** What the build checks know about the page layout: flow pages are not measured. */
export type PageLayout = { model: "flow" } | { model: "fixed"; pages: FixedPage[] };

/**
 * The fixed pages of a document: every element that matches pageRoots holds
 * the content of one page, and each page's content area is width x height
 * (CSS lengths).
 */
export type FixedPageFrame = { pageRoots: string; width: string; height: string };

// The parts of the page's DOM that the measuring code below uses. The project
// compiles without the DOM library, and this code runs in Chrome.
type Box = { top: number; right: number; bottom: number; left: number; width: number; height: number };
type DomElement = {
  tagName: string;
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
    querySelectorAll(selector: string): Iterable<DomElement>;
  };
  getComputedStyle(el: DomElement): { overflowX: string; overflowY: string };
};

// The one-pager is one fixed page: the whole document body. The deck (#16)
// gives each slide its own page root.
const ONE_PAGE_ROOT = "body";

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
  IMG: "image",
};

/**
 * The layout of a fixed-page document, measured page by page in the layout
 * that print uses. A flow document is not measured (D22: Chrome breaks its
 * pages).
 */
export async function measureLayout(html: string, type: DocumentType, style: Style): Promise<PageLayout> {
  if (type.pageModel === "flow") return { model: "flow" };
  const r = style.roles;
  const { widthMm, heightMm } = type.pageSize;
  // The page geometry roles are CSS lengths, so Chrome works out the content area.
  const width = `calc(${widthMm}mm - ${r["page-margin-left"]} - ${r["page-margin-right"]})`;
  const height = `calc(${heightMm}mm - ${r["page-margin-top"]} - ${r["page-margin-bottom"]})`;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.emulateMedia({ media: "print" });
    await page.setContent(html, { waitUntil: "load" });
    // Print lays the page out at the content area's width; the screen at the
    // viewport's. A scrollbar would take width from the layout.
    await page.addStyleTag({ content: `html { width: ${width}; scrollbar-width: none; }` });
    return { model: "fixed", pages: await measureFixedPages(page, { pageRoots: ONE_PAGE_ROOT, width, height }) };
  } finally {
    await browser.close();
  }
}

/**
 * Measures every fixed page of a loaded Chrome page, once the fonts that its
 * layout uses have loaded: a font that arrives late changes line breaks, so a
 * measurement before it would be wrong.
 */
export async function measureFixedPages(page: Page, frame: FixedPageFrame): Promise<FixedPage[]> {
  return page.evaluate(
    async ({ frame, blockNames, lineAttribute, componentAttribute }) => {
      const { document, getComputedStyle } = globalThis as unknown as BrowserGlobals;
      // Reading the layout makes Chrome start loading the fonts it uses; ready
      // then waits for them, and for the layout they give.
      void document.body.offsetHeight;
      await document.fonts.ready;

      // Sub-pixel rounding is not overflow.
      const TOLERANCE_PX = 0.5;
      const PX_PER_MM = 96 / 25.4;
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

      const nameOf = (el: DomElement) => {
        const component = el.getAttribute(componentAttribute);
        return component === null ? blockNames[el.tagName] : `component "${component}"`;
      };
      const lineOf = (el: DomElement) => {
        const line = Number(el.getAttribute(lineAttribute));
        return Number.isInteger(line) && line > 0 ? line : undefined;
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
          if (worst.px <= TOLERANCE_PX || (box.width === 0 && box.height === 0)) continue;
          if (named) {
            found.push(worst);
          } else if (worst.edge === "clipped") {
            // A box with no source name clips: name the content it belongs to.
            const owner = el.closest(`[${lineAttribute}]`);
            if (owner !== null && root.contains(owner) && nameOf(owner) !== undefined) found.push({ ...worst, el: owner });
          }
        }
        // The first overflowing content, in source order, that holds no other
        // overflowing content: a list item, not its list.
        const first = found.find((f) => !found.some((g) => g.el !== f.el && f.el.contains(g.el)));
        if (first === undefined) return { overflow: undefined };
        const component = first.el.parentElement?.closest(`[${componentAttribute}]`);
        return {
          overflow: {
            what: nameOf(first.el) ?? first.el.tagName.toLowerCase(),
            line: lineOf(first.el),
            inComponent: component === null || component === undefined ? undefined : { name: component.getAttribute(componentAttribute) ?? "", line: lineOf(component) },
            edge: first.edge,
            byMm: first.px / PX_PER_MM,
          },
        };
      });
    },
    { frame, blockNames: BLOCK_NAMES, lineAttribute: SOURCE_LINE_ATTRIBUTE, componentAttribute: COMPONENT_ATTRIBUTE },
  );
}
