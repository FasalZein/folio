import type { RootContent } from "mdast";
import { checkGrids } from "./components/grid";
import { checkComponents, closingFence, cutCodeBlock, isLeftOpen, parseMarkdown, SourceCheckError, type ReferenceProblem } from "./components/named-block";
import type { MarkdownBody } from "./components/definition";
import { DataFileError, type DataFile } from "./data-file";
import { rejectNotes } from "./notes";
import { rejectCovers } from "./components/cover";
import { rejectTables, TABLE_REGION, TABLE_SLIDE_LAYOUT } from "./components/data-table";
import { contents } from "./components/contents";
import { findRawHtml } from "./raw-html";
import { checkSlidePictures, NOT_IN_NOTES } from "./picture";
import { findAddressProblems } from "./source-addresses";
import { speakerNotesText } from "./speaker-notes";
import { isSlideLayoutName, regionsOf, SLIDE_LAYOUT_NAMES, type RegionName, type SlideLayoutName } from "./slide-layouts";
import type { TypeRoleName } from "./roles";
import { barChart } from "./components/bar-chart";
import { label } from "./components/label";

// D19: a deck is its own file; each slide names a layout. The source forms
// are ones the parser already reads (D16), so none can be taken for prose and
// none is an HTML comment (D15):
//
//   ::slide{layout="cover"}     starts a slide; it runs to the next ::slide line
//   :::title                    a region of the slide's layout, as a named block
//   Harbour Lantern Review
//   :::
//   :::notes                    speaker notes: written only to the PowerPoint file's notes, as plain text (#66)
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
export const NOTES = "notes";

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
  /** D11: the speaker notes as plain text, data references filled (#66), for the PowerPoint renderer. No PDF or HTML output shows them. */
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
 * addresses that are not allowed (src/source-addresses.ts), and checks each
 * picture in a region (src/picture.ts; sourceDir is the source file's folder,
 * D110). Throws one SourceCheckError with every problem, each on its source line.
 */
export function parseDeck(markdown: string, file: string, sourceDir: string, data: DataFile | undefined): Deck {
  // D87: PowerPoint breaks a line at a soft hyphen (U+00AD) and draws a hyphen
  // there, where Chrome may not; so a deck drops every soft hyphen, and neither
  // the slides nor the PowerPoint file break there. Line numbers stay the same.
  markdown = markdown.replaceAll(SOFT_HYPHEN, "");
  // #72: a data file value reaches a slide as text too, so its soft hyphens go the same way.
  if (data !== undefined) data = { ref: data.ref, values: withoutSoftHyphens(data.values, data.ref, []) as DataFile["values"] };
  const tree = parseMarkdown(markdown);
  const rawHtml = findRawHtml(tree, file);
  // Link addresses anywhere in the deck, slide regions included; checkRegionBody checks the pictures.
  const structure: ReferenceProblem[] = findAddressProblems(tree, file, { checkedBy: "pictures" });
  const components: ReturnType<typeof checkComponents> = { problems: [], references: [] };
  const drafts: Draft[] = [];
  const report = (line: number, reason: string) => structure.push({ file, line, reason });
  const reportOnSlide = (slide: Draft, line: number, reason: string) => report(line, `slide ${slide.number}: ${reason}`);
  const read: DeckRead = { markdown, file, sourceDir, data, structure, components, drafts, report, reportOnSlide };

  tree.children.forEach((node, i) => {
    // #81: a block that a colon line ended inside its last code block leaves
    // that code block's closing fence, which opens a code block of its own; the
    // cut (reportBlockEnd) is the one reason.
    if (!isLeftoverFence(node, tree.children[i - 1], markdown)) readNode(node, read);
  });

  if (drafts.length + structure.length === 0) report(1, `a deck has no slides: start each slide with a ::${SLIDE}{${LAYOUT_ATTRIBUTE}="..."} line (layouts: ${SLIDE_LAYOUT_NAMES.join(", ")})`);
  const slides = drafts.flatMap((draft) => finishSlide(draft, reportOnSlide));
  if (structure.length + components.problems.length + components.references.length + rawHtml.length > 0) {
    throw new SourceCheckError(components.problems, [...components.references, ...structure], rawHtml);
  }
  return { slides };
}

/**
 * A data file's values with every U+00AD dropped from the keys and the text, so
 * a key still matches the source that names it (D87). Two keys of one group
 * that become the same key fail, naming the data file (ref) and both keys:
 * otherwise one value would replace the other with no message.
 */
function withoutSoftHyphens(value: unknown, ref: string, path: readonly string[]): unknown {
  if (typeof value === "string") return value.replaceAll(SOFT_HYPHEN, "");
  if (Array.isArray(value)) return value.map((item, index) => withoutSoftHyphens(item, ref, [...path, String(index)]));
  if (typeof value !== "object" || value === null) return value;
  const clean = new Map<string, string>();
  const entries = Object.entries(value).map(([key, item]): [string, unknown] => {
    const cleanKey = key.replaceAll(SOFT_HYPHEN, "");
    const first = clean.get(cleanKey);
    if (first !== undefined) {
      throw new DataFileError(`${ref}: data file: keys ${writtenKey([...path, first])} and ${writtenKey([...path, key])} are one key on a slide, because a deck drops soft hyphens (U+00AD): rename one`);
    }
    clean.set(cleanKey, key);
    return [cleanKey, withoutSoftHyphens(item, ref, [...path, key])];
  });
  return Object.fromEntries(entries);
}

/** A key path as a message shows it: names joined by dots, quoted, with a soft hyphen written as \u00ad so it can be seen. */
const writtenKey = (path: readonly string[]) => `"${path.join(".").replaceAll(SOFT_HYPHEN, "\\u00ad")}"`;

/** What parseDeck reads and collects while it walks the top-level blocks. */
type DeckRead = {
  markdown: string;
  file: string;
  sourceDir: string;
  data: DataFile | undefined;
  structure: ReferenceProblem[];
  components: ReturnType<typeof checkComponents>;
  /** The slides so far; the last one takes the blocks that follow its ::slide line. */
  drafts: Draft[];
  report: (line: number, reason: string) => void;
  reportOnSlide: ReportOnSlide;
};

/** One top-level block of the deck: a ::slide line starts a slide, and any other block belongs to the slide before it. */
function readNode(node: RootContent, read: DeckRead): void {
  // Raw HTML is reported once, by findRawHtml.
  if (node.type === "html") return;
  if (node.type === "leafDirective" && node.name === SLIDE) {
    read.drafts.push(startSlide(node, read.drafts.length + 1, read.reportOnSlide));
    return;
  }
  const slide = read.drafts.at(-1);
  if (slide === undefined) read.report(lineOf(node), `text outside any slide: a deck holds only slides, and each slide starts with a ::${SLIDE}{${LAYOUT_ATTRIBUTE}="..."} line (layouts: ${SLIDE_LAYOUT_NAMES.join(", ")})`);
  else readOnSlide(node, slide, read);
}

/** A block after a ::slide line: the notes block or a region. */
function readOnSlide(node: RootContent, slide: Draft, read: DeckRead): void {
  if (node.type === "containerDirective" && node.name === NOTES) return readNotes(node, slide, read);
  // A slide with an unknown layout is reported on its ::slide line; its regions cannot be checked.
  if (slide.layout !== undefined) readRegionNode(node, slide, slide.layout, read);
}

function readNotes(node: ContainerDirective, slide: Draft, read: DeckRead): void {
  const { markdown, reportOnSlide } = read;
  if (slide.hasNotes) reportOnSlide(slide, lineOf(node), `a second :::${NOTES} block: a slide has one`);
  checkNoAttributes(node, `:::${NOTES}`, (reason) => reportOnSlide(slide, lineOf(node), reason));
  // #57: the parser takes every later line, the next slide included, into an open notes block.
  slide.hasNotes = true;
  if (isOpenOnDeck(node, markdown)) reportOnSlide(slide, lineOf(node), `the :::${NOTES} block is not closed: a notes block ends with its own ${closingFence(node, markdown)} line`);
  // A notes block that ended in the wrong place has that one reason; its text is not read.
  else if (!reportBlockEnd(node, `the :::${NOTES} block`, slide, read)) {
    // D108: speaker notes read no table (its cells would be dropped), so a table there fails as in a region.
    read.structure.push(...rejectTables(node, read.file), ...findAddressProblems({ type: "root", children: node.children }, read.file, NOT_IN_NOTES));
    slide.notes = speakerNotesText(node.children, markdown, read.file, read.data, read.components.references);
  }
}

/** A block on a slide whose layout is known: it must be one of the layout's regions. */
function readRegionNode(node: RootContent, slide: Draft, layout: SlideLayoutName, read: DeckRead): void {
  const regionNames: RegionName<SlideLayoutName>[] = regionsOf(layout).map(([name]) => name);
  const known = `regions of layout "${layout}": ${regionNames.join(", ")}; speaker notes go in a :::${NOTES} block`;
  if (node.type !== "containerDirective") {
    read.reportOnSlide(slide, lineOf(node), `content outside a region: put it in a region block such as :::${regionNames[0]} ... ::: (${known})`);
    return;
  }
  const name = regionNames.find((region) => region === node.name);
  if (name === undefined) read.reportOnSlide(slide, lineOf(node), `layout "${layout}" has no region "${node.name}" (${known})`);
  else readRegion(node, name, slide, layout, read);
}

function readRegion(node: ContainerDirective, name: RegionName<SlideLayoutName>, slide: Draft, layout: SlideLayoutName, read: DeckRead): void {
  const { markdown, reportOnSlide } = read;
  if (slide.regions.has(name)) reportOnSlide(slide, lineOf(node), `region "${name}" is filled twice`);
  checkNoAttributes(node, `region "${name}"`, (reason) => reportOnSlide(slide, lineOf(node), reason));
  // #48, #57: a region is closed only by its own closing line, as a named block is (isOpenOnDeck).
  if (isOpenOnDeck(node, markdown)) {
    // Its body holds the lines after the missing closing line, so it is not checked.
    reportOnSlide(slide, lineOf(node), `region "${name}" is not closed: a region ends with its own ${closingFence(node, markdown)} line`);
    slide.openRegions.add(name);
  } else if (reportBlockEnd(node, `region "${name}"`, slide, read)) {
    // Its body is cut short or holds the next slide; that is the one reason.
    slide.openRegions.add(name);
  } else {
    checkRegionBody(node, name, slide, layout, read);
  }
  slide.regions.set(name, { name, line: lineOf(node), body: node.children });
}

/** Checks the blocks of a closed region and collects their problems. */
function checkRegionBody(node: ContainerDirective, name: RegionName<SlideLayoutName>, slide: Draft, layout: SlideLayoutName, read: DeckRead): void {
  const { markdown, file, data, structure, components } = read;
  // D63: notes print at the end of a flow document; a slide region takes none.
  structure.push(...rejectNotes(node, markdown, file, "deck"));
  // D110: before the component check, as in parseSource.
  structure.push(...checkSlidePictures(node.children, file, read.sourceDir));
  // D19: slides are not derived from a document, so a deck has no sections to list.
  structure.push(...rejectContents(node, file));
  // D108: a pipe table stands only in the table region of the table slide layout, as its direct block.
  if (layout === TABLE_SLIDE_LAYOUT && name === TABLE_REGION) checkTableRegion(node, slide, read);
  else structure.push(...rejectTables(node, file));
  // D22, D24: a cover is a page of a flow document; a slide takes none. As in
  // parseSource, that is the one reason: the region's components are not checked (#81).
  const covers = rejectCovers(node, file, "deck");
  if (covers.length > 0) {
    structure.push(...covers);
    return;
  }
  const titleRegion = TITLE_ROLES.has(regionsOf(layout).find(([region]) => region === name)?.[1].role ?? "body");
  // D81: on the chart layout the bar chart's takeaway is the slide title, so a label may stand above the chart block.
  const checked = checkComponents(node, markdown, file, data, { titleRegion, chartRegion: layout === CHART_LAYOUT });
  components.problems.push(...checked.problems, ...checkGrids(node, file));
  if (layout === CHART_LAYOUT) checkChartRegion(node, (line, reason) => read.reportOnSlide(slide, line, reason));
  components.references.push(...checked.references);
}

type ReportOnSlide = (slide: Draft, line: number, reason: string) => void;

/**
 * Whether a region or notes block is left open (isLeftOpen), or holds a
 * ::slide line (#71). A slide line inside the block means the parser took the
 * next slide into it; when that slide has no block of its own, a later colon
 * line closes the block and isLeftOpen alone sees a closed block.
 */
function isOpenOnDeck(node: ContainerDirective, markdown: string): boolean {
  return isLeftOpen(node, markdown) || node.children.some((child) => child.type === "leafDirective" && child.name === SLIDE);
}

/**
 * #81: a closed region or notes block that still ended in the wrong place.
 * A ::slide line inside an open block within it (the next slide is dropped),
 * or a line of colons inside its last code block, which ended it there, as it
 * ends a named block (#57). Reports the one reason and returns true, or
 * returns false.
 */
function reportBlockEnd(node: ContainerDirective, what: string, slide: Draft, read: DeckRead): boolean {
  const { markdown, reportOnSlide } = read;
  const nested = nestedSlide(node);
  if (nested !== undefined) {
    reportOnSlide(slide, lineOf(nested.slide), `the ::${SLIDE} line is inside the ${nested.holder.name} block on line ${lineOf(nested.holder)}: close that block with its own ${closingFence(nested.holder, markdown)} line before the next slide`);
    return true;
  }
  const cut = cutCodeBlock(node, markdown);
  if (cut === undefined) return false;
  reportOnSlide(slide, cut.line, `the code block has no closing line before the line of colons on line ${cut.colonsLine}, which ends ${what}: a line of colons ends a block inside a code block too, so close the code block first, or open ${what} with more colons than that line`);
  return true;
}

/** Whether node is a code block on the line after the colon line that ended the block before it inside its last code block. */
function isLeftoverFence(node: RootContent, before: RootContent | undefined, markdown: string): boolean {
  if (node.type !== "code" || before?.type !== "containerDirective") return false;
  const cut = cutCodeBlock(before, markdown);
  return cut !== undefined && lineOf(node) === cut.colonsLine + 1;
}

/** The first ::slide line inside a block below node, with the block that holds it. */
function nestedSlide(node: ContainerDirective): { slide: LeafDirective; holder: ContainerDirective } | undefined {
  for (const child of node.children) {
    if (child.type !== "containerDirective") continue;
    const slide = child.children.find((inner): inner is LeafDirective => inner.type === "leafDirective" && inner.name === SLIDE);
    const found = slide === undefined ? nestedSlide(child) : { slide, holder: child };
    if (found !== undefined) return found;
  }
  return undefined;
}

/** Reads a ::slide line: its layout and nothing else. */
function startSlide(node: LeafDirective, number: number, report: ReportOnSlide): Draft {
  const line = lineOf(node);
  const draft: Draft = { layout: undefined, number, line, regions: new Map(), openRegions: new Set(), notes: undefined, hasNotes: false };
  if (node.children.length > 0) report(draft, line, `a ::${SLIDE} line takes no [label]`);
  draft.layout = layoutOf(node.attributes ?? {}, (reason) => report(draft, line, reason));
  return draft;
}

/** The layout that a ::slide line's attributes name, or undefined after reporting each attribute problem. */
function layoutOf(attributes: Record<string, string | null | undefined>, report: (reason: string) => void): SlideLayoutName | undefined {
  const layouts = `layouts: ${SLIDE_LAYOUT_NAMES.join(", ")}`;
  const unknown = Object.keys(attributes).filter((name) => name !== LAYOUT_ATTRIBUTE);
  for (const name of unknown) report(`unknown attribute "${name}" on the ::${SLIDE} line (allowed: ${LAYOUT_ATTRIBUTE})`);
  const layout = attributes[LAYOUT_ATTRIBUTE];
  // undefined, null or "": no layout named.
  if (!layout) report(`names no layout: write ::${SLIDE}{${LAYOUT_ATTRIBUTE}="..."} (${layouts})`);
  else if (!isSlideLayoutName(layout)) report(`unknown layout "${layout}" (${layouts})`);
  else return layout;
  return undefined;
}

/** A checked slide from a draft whose layout is known, after its required regions are checked. */
function finishSlide(draft: Draft, report: ReportOnSlide): Slide[] {
  const { layout } = draft;
  if (layout === undefined) return [];
  const regions: FilledRegion<SlideLayoutName>[] = [];
  for (const [name, region] of regionsOf(layout)) {
    const filled = draft.regions.get(name);
    if (hasContent(filled)) regions.push(filled);
    else if (region.required && !draft.openRegions.has(name)) reportRequired(draft, layout, name, filled, report);
  }
  // Every region name above came from this slide's layout.
  return [{ layout, number: draft.number, line: draft.line, regions, notes: draft.notes } as Slide];
}

const hasContent = (region: FilledRegion<SlideLayoutName> | undefined): region is FilledRegion<SlideLayoutName> => region !== undefined && region.body.length > 0;

/** A required region that is missing or empty, on its line. */
function reportRequired(draft: Draft, layout: SlideLayoutName, name: string, filled: FilledRegion<SlideLayoutName> | undefined, report: ReportOnSlide): void {
  if (filled === undefined) report(draft, draft.line, `region "${name}" of layout "${layout}" is required and missing: add a :::${name} block`);
  else report(draft, filled.line, `region "${name}" of layout "${layout}" is required and empty`);
}

/**
 * D81: the chart layout places one bar chart block in two columns, with an
 * optional label above it; any other block has no place there and would be
 * drawn over the chart. Runs after checkComponents, so blocks are components.
 * The bar chart and the label are the only blocks a chart region takes.
 * A fenced block that failed its own check is still a code block; it counts
 * by its fence tag, so a bar chart with a field problem is the chart and that
 * problem is the one reason (#81).
 */
function checkChartRegion(node: ContainerDirective, report: (line: number, reason: string) => void): void {
  let charts = 0;
  for (const child of node.children) {
    const name = child.type === "folioComponent" ? child.name : child.type === "code" ? (child.lang ?? "code block") : child.type;
    if (name === barChart.name && ++charts > 1) report(lineOf(child), `region "${node.name}" holds a second bar chart: a chart slide holds one; put the next chart on its own chart slide`);
    else if (name !== barChart.name && name !== label.name) report(lineOf(child), `region "${node.name}" takes one bar chart and an optional label above it, not a ${name}`);
  }
  if (charts === 0) report(lineOf(node), `region "${node.name}" holds no bar chart: write one ${barChart.name} block in it`);
}

/**
 * D108: the table region holds one pipe table, as a block of its own; the
 * paragraph under it is its source line (D107). A table inside another block
 * of the region fails as in any other region. Runs before checkComponents
 * makes the table a component, so it reads the pipe tables themselves.
 */
function checkTableRegion(node: ContainerDirective, slide: Draft, read: DeckRead): void {
  let tables = 0;
  for (const child of node.children) {
    if (child.type !== "table") read.structure.push(...rejectTables(child, read.file));
    else if (++tables > 1) read.reportOnSlide(slide, lineOf(child), `region "${node.name}" holds a second table: a table slide holds one; put the next table on its own table slide`);
  }
  if (tables === 0) read.reportOnSlide(slide, lineOf(node), `region "${node.name}" holds no table: write one pipe table in it`);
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
