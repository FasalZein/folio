import type { RootContent } from "mdast";
import { checkGrids } from "./components/grid";
import { checkComponents, closingFence, isLeftOpen, parseMarkdown, SourceCheckError, type ReferenceProblem } from "./components/named-block";
import type { MarkdownBody } from "./components/definition";
import type { DataFile } from "./data-file";
import { rejectNotes } from "./notes";
import { rejectCovers } from "./components/cover";
import { contents } from "./components/contents";
import { findRawHtml } from "./raw-html";
import { findAddressProblems } from "./source-addresses";
import { isSlideLayoutName, regionsOf, SLIDE_LAYOUT_NAMES, type RegionName, type SlideLayoutName, type TypeRoleName } from "./slide-layouts";

// D19: a deck is its own file; each slide names a layout. The source forms
// are ones the parser already reads (D16), so none can be taken for prose and
// none is an HTML comment (D15):
//
//   ::slide{layout="cover"}     starts a slide; it runs to the next ::slide line
//   :::title                    a region of the slide's layout, as a named block
//   Harbour Lantern Review
//   :::
//   :::notes                    speaker notes: kept as plain data, never rendered
//   Welcome the board.
//   :::
//
// A region holds Markdown and the components that work in a document; a named
// block inside a region takes one more colon on the region's fences.

/** The leaf directive that starts a slide, and its one attribute. */
const SLIDE = "slide";
const LAYOUT_ATTRIBUTE = "layout";
/**
 * Ticket #29: a slide title region is a region set in the display or title
 * role (the cover's title, the statement). Its paragraphs are the slide title,
 * so a label may stand above them and a mark may stand in them.
 */
const TITLE_ROLES: ReadonlySet<TypeRoleName> = new Set(["display", "title"]);
/** The layout that a bar chart on a deck takes (D81). */
const CHART_LAYOUT: SlideLayoutName = "chart";
/** The named block that holds a slide's speaker notes. */
const NOTES = "notes";

type ContainerDirective = Extract<RootContent, { type: "containerDirective" }>;
type LeafDirective = Extract<RootContent, { type: "leafDirective" }>;

/** A filled region of a slide: its name, its source line and its checked Markdown. */
export type FilledRegion<L extends SlideLayoutName> = { name: RegionName<L>; line: number; body: MarkdownBody };

type SlideOf<L extends SlideLayoutName> = {
  layout: L;
  /** 1-based, in source order. */
  number: number;
  /** The source line of the slide's ::slide line. */
  line: number;
  /** The filled regions, in the layout's reading order. Every required region is here. */
  regions: FilledRegion<L>[];
  /** D11: the speaker notes as written, for the PowerPoint renderer. No PDF or HTML output shows them. */
  notes: string | undefined;
};

/** One checked slide. */
export type Slide = { [L in SlideLayoutName]: SlideOf<L> }[SlideLayoutName];

const SOFT_HYPHEN = "\u00ad";

/** A checked deck: plain data that every renderer reads (D12). */
export type Deck = { slides: Slide[] };

/** A slide while its source is read. Its layout is undefined when the ::slide line names no known layout. */
type Draft = {
  layout: SlideLayoutName | undefined;
  number: number;
  line: number;
  regions: Map<string, FilledRegion<SlideLayoutName>>;
  /** Regions reported as not closed: their body is not checked, so an empty one is not reported again. */
  openRegions: Set<string>;
  notes: string | undefined;
  hasNotes: boolean;
};

const lineOf = (node: RootContent) => node.position?.start.line ?? 1;

/**
 * Parses a deck source body into slides, checks the slide structure and every
 * component in a region (D17), and rejects raw HTML (D15), images and link
 * addresses that are not allowed (src/source-addresses.ts). Throws one
 * SourceCheckError with every problem, each on its source line.
 */
export function parseDeck(markdown: string, file: string, data: DataFile | undefined): Deck {
  // D87: PowerPoint breaks a line at a soft hyphen (U+00AD) and draws a hyphen
  // there, where Chrome may not; so a deck drops every soft hyphen, and neither
  // the slides nor the PowerPoint file break there. Line numbers stay the same.
  markdown = markdown.replaceAll(SOFT_HYPHEN, "");
  const tree = parseMarkdown(markdown);
  const rawHtml = findRawHtml(tree, file);
  // Images and link addresses anywhere in the deck, slide regions included.
  const structure: ReferenceProblem[] = findAddressProblems(tree, file);
  const components: ReturnType<typeof checkComponents> = { problems: [], references: [] };
  const drafts: Draft[] = [];
  const report = (line: number, reason: string) => structure.push({ file, line, reason });
  const reportOnSlide = (slide: Draft, line: number, reason: string) => report(line, `slide ${slide.number}: ${reason}`);

  for (const node of tree.children) {
    // Raw HTML is reported once, by findRawHtml.
    if (node.type === "html") continue;
    if (node.type === "leafDirective" && node.name === SLIDE) {
      drafts.push(startSlide(node, drafts.length + 1, reportOnSlide));
      continue;
    }
    const slide = drafts.at(-1);
    if (slide === undefined) {
      report(lineOf(node), `text outside any slide: a deck holds only slides, and each slide starts with a ::${SLIDE}{${LAYOUT_ATTRIBUTE}="..."} line (layouts: ${SLIDE_LAYOUT_NAMES.join(", ")})`);
      continue;
    }
    if (node.type === "containerDirective" && node.name === NOTES) {
      if (slide.hasNotes) reportOnSlide(slide, lineOf(node), `a second :::${NOTES} block: a slide has one`);
      checkNoAttributes(node, `:::${NOTES}`, (reason) => reportOnSlide(slide, lineOf(node), reason));
      // #57: the parser takes every later line, the next slide included, into an open notes block.
      if (isLeftOpen(node, markdown)) reportOnSlide(slide, lineOf(node), `the :::${NOTES} block is not closed: a notes block ends with its own ${closingFence(node, markdown)} line`);
      slide.hasNotes = true;
      slide.notes = notesText(node, markdown);
      continue;
    }
    // A slide with an unknown layout is reported on its ::slide line; its regions cannot be checked.
    if (slide.layout === undefined) continue;
    const regionNames: RegionName<SlideLayoutName>[] = regionsOf(slide.layout).map(([name]) => name);
    const known = `regions of layout "${slide.layout}": ${regionNames.join(", ")}; speaker notes go in a :::${NOTES} block`;
    if (node.type === "containerDirective") {
      const name = regionNames.find((region) => region === node.name);
      if (name === undefined) {
        reportOnSlide(slide, lineOf(node), `layout "${slide.layout}" has no region "${node.name}" (${known})`);
        continue;
      }
      if (slide.regions.has(name)) reportOnSlide(slide, lineOf(node), `region "${name}" is filled twice`);
      checkNoAttributes(node, `region "${name}"`, (reason) => reportOnSlide(slide, lineOf(node), reason));
      // #48, #57: a region is closed only by its own closing line, as a named block is (isLeftOpen).
      if (isLeftOpen(node, markdown)) {
        // Its body holds the lines after the missing closing line, so it is not checked.
        reportOnSlide(slide, lineOf(node), `region "${name}" is not closed: a region ends with its own ${closingFence(node, markdown)} line`);
        slide.regions.set(name, { name, line: lineOf(node), body: node.children });
        slide.openRegions.add(name);
        continue;
      }
      // D63: notes print at the end of a flow document; a slide region takes none.
      structure.push(...rejectNotes(node, markdown, file, "deck"));
      // D22, D24: a cover is a page of a flow document; a slide takes none.
      structure.push(...rejectCovers(node, file, "deck"));
      // D19: slides are not derived from a document, so a deck has no sections to list.
      structure.push(...rejectContents(node, file));
      const titleRegion = TITLE_ROLES.has(regionsOf(slide.layout).find(([region]) => region === name)?.[1].role ?? "body");
      // D81: on the chart layout the bar chart's takeaway is the slide title, so a label may stand above the chart block.
      const checked = checkComponents(node, markdown, file, data, { titleRegion, chartRegion: slide.layout === CHART_LAYOUT });
      components.problems.push(...checked.problems, ...checkGrids(node, file));
      if (slide.layout === CHART_LAYOUT) checkChartRegion(node, (line, reason) => reportOnSlide(slide, line, reason));
      components.references.push(...checked.references);
      slide.regions.set(name, { name, line: lineOf(node), body: node.children });
      continue;
    }
    reportOnSlide(slide, lineOf(node), `content outside a region: put it in a region block such as :::${regionNames[0]} ... ::: (${known})`);
  }

  if (drafts.length === 0 && structure.length === 0) report(1, `a deck has no slides: start each slide with a ::${SLIDE}{${LAYOUT_ATTRIBUTE}="..."} line (layouts: ${SLIDE_LAYOUT_NAMES.join(", ")})`);
  const slides = drafts.flatMap((draft) => finishSlide(draft, reportOnSlide));
  if (structure.length > 0 || components.problems.length > 0 || components.references.length > 0 || rawHtml.length > 0) {
    throw new SourceCheckError(components.problems, [...components.references, ...structure], rawHtml);
  }
  return { slides };
}

type ReportOnSlide = (slide: Draft, line: number, reason: string) => void;

/** Reads a ::slide line: its layout and nothing else. */
function startSlide(node: LeafDirective, number: number, report: ReportOnSlide): Draft {
  const line = lineOf(node);
  const draft: Draft = { layout: undefined, number, line, regions: new Map(), openRegions: new Set(), notes: undefined, hasNotes: false };
  const attributes = node.attributes ?? {};
  const layouts = `layouts: ${SLIDE_LAYOUT_NAMES.join(", ")}`;
  if (node.children.length > 0) report(draft, line, `a ::${SLIDE} line takes no [label]`);
  for (const name of Object.keys(attributes)) {
    if (name !== LAYOUT_ATTRIBUTE) report(draft, line, `unknown attribute "${name}" on the ::${SLIDE} line (allowed: ${LAYOUT_ATTRIBUTE})`);
  }
  const layout = attributes[LAYOUT_ATTRIBUTE];
  if (layout === undefined || layout === null || layout === "") {
    report(draft, line, `names no layout: write ::${SLIDE}{${LAYOUT_ATTRIBUTE}="..."} (${layouts})`);
  } else if (!isSlideLayoutName(layout)) {
    report(draft, line, `unknown layout "${layout}" (${layouts})`);
  } else {
    draft.layout = layout;
  }
  return draft;
}

/** A checked slide from a draft whose layout is known, after its required regions are checked. */
function finishSlide(draft: Draft, report: ReportOnSlide): Slide[] {
  const { layout } = draft;
  if (layout === undefined) return [];
  const regions: FilledRegion<SlideLayoutName>[] = [];
  for (const [name, region] of regionsOf(layout)) {
    const filled = draft.regions.get(name);
    if (filled !== undefined && filled.body.length > 0) {
      regions.push(filled);
    } else if (region.required && !draft.openRegions.has(name)) {
      if (filled === undefined) report(draft, draft.line, `region "${name}" of layout "${layout}" is required and missing: add a :::${name} block`);
      else report(draft, filled.line, `region "${name}" of layout "${layout}" is required and empty`);
    }
  }
  // Every region name above came from this slide's layout.
  return [{ layout, number: draft.number, line: draft.line, regions, notes: draft.notes } as Slide];
}

/** The bar chart component and the label component: the only blocks a chart region takes (D81). */
const BAR_CHART = "bar-chart";
const LABEL = "label";

/**
 * D81: the chart layout places one bar chart block in two columns, with an
 * optional label above it; any other block has no place there and would be
 * drawn over the chart. Runs after checkComponents, so blocks are components.
 */
function checkChartRegion(node: ContainerDirective, report: (line: number, reason: string) => void): void {
  let charts = 0;
  for (const child of node.children) {
    const name = child.type === "folioComponent" ? child.name : child.type;
    if (name === BAR_CHART && ++charts > 1) report(lineOf(child), `region "${node.name}" holds a second bar chart: a chart slide holds one; put the next chart on its own chart slide`);
    else if (name !== BAR_CHART && name !== LABEL) report(lineOf(child), `region "${node.name}" takes one bar chart and an optional label above it, not a ${name}`);
  }
  if (charts === 0) report(lineOf(node), `region "${node.name}" holds no bar chart: write one ${BAR_CHART} block in it`);
}

/** Each contents block below node, on its line: a deck has no contents list. */
function rejectContents(node: ContainerDirective, file: string): ReferenceProblem[] {
  const found: ReferenceProblem[] = [];
  const visit = (child: RootContent) => {
    if (child.type === "code" && child.lang === contents.name) {
      found.push({ file, line: lineOf(child), reason: `component "${contents.name}": a deck has no contents list; a contents list is for flow documents such as a report` });
    }
    if ("children" in child) for (const inner of child.children) visit(inner);
  };
  for (const child of node.children) visit(child);
  return found;
}

/** A region or notes block takes no {attributes} and no [label]. */
function checkNoAttributes(node: ContainerDirective, what: string, report: (reason: string) => void): void {
  const [first] = node.children;
  if (first?.type === "paragraph" && first.data?.directiveLabel === true) report(`${what} takes no [label]`);
  const names = Object.keys(node.attributes ?? {});
  if (names.length > 0) report(`${what} takes no attributes (found: ${names.join(", ")})`);
}

/** The speaker notes as the author wrote them, between the block's fences. */
function notesText(node: ContainerDirective, markdown: string): string | undefined {
  const first = node.children[0];
  const last = node.children.at(-1);
  const text = markdown.slice(first?.position?.start.offset ?? 0, last?.position?.end.offset ?? 0).trim();
  return text === "" ? undefined : text;
}
