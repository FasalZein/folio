import type { AlignType, Code, Nodes, Paragraph, Root, RootContent, Table, TableRow } from "mdast";
import { gfmFootnoteFromMarkdown } from "mdast-util-gfm-footnote";
import { gfmTableFromMarkdown } from "mdast-util-gfm-table";
import { gfmFootnote } from "micromark-extension-gfm-footnote";
import { gfmTable } from "micromark-extension-gfm-table";
import remarkDirective from "remark-directive";
import remarkParse from "remark-parse";
import { unified, type Processor } from "unified";
import { lookupKey, TEXT_REFERENCE_NAME, type DataFile } from "../data-file";
import type { DocumentType } from "../document-types";
import { FolioError } from "../errors";
import { checkNotes, rejectNotes } from "../notes";
import { findRawHtml, formatRawHtml, type RawHtmlPlace } from "../raw-html";
import { checkPictures } from "../picture";
import { findAddressProblems } from "../source-addresses";
import { checkFields, formatProblem, type LocatedProblem, type SourceLocation } from "./check";
import type { ComponentNode, MarkdownBody } from "./definition";
import { fencedComponent } from "./fenced-block";
import { componentOfForm, namesOfForm } from "./index";
import { rejectCovers } from "./cover";
import { barChart } from "./bar-chart";
import { callout } from "./callout";
import { dataTable, NUMBER_CELL_CLASS, TABLE_NUMBER } from "./data-table";
import { label } from "./label";
import { mark } from "./mark";

// D16: components that hold text are named blocks with attributes
// (:::callout{type="warning"} ... :::), parsed with generic directives.
// D63: notes use the Markdown footnote form, read with the GFM footnote
// extension alone, not the whole of GFM: remark-gfm would also turn on
// strikethrough, task lists and autolinks, which no ticket asks for.
// D103: the GitHub table form alone makes a pipe table a data table.
const parser = unified().use(remarkParse).use(remarkDirective).use(remarkFootnotes).use(remarkTables);

function remarkFootnotes(this: Processor) {
  const data = this.data();
  (data.micromarkExtensions ??= []).push(gfmFootnote());
  (data.fromMarkdownExtensions ??= []).push(gfmFootnoteFromMarkdown());
}

function remarkTables(this: Processor) {
  const data = this.data();
  (data.micromarkExtensions ??= []).push(gfmTable());
  (data.fromMarkdownExtensions ??= []).push(gfmTableFromMarkdown());
}

/**
 * Parses a document source, rejects raw HTML (D15) and link addresses that
 * are not allowed (src/source-addresses.ts), checks every picture and turns it
 * into a figure (src/picture.ts; sourceDir is the source file's folder, D109), and checks every named
 * block and fenced component block against its component's schema (D17).
 * Replaces each data reference in running text with its value from the data
 * file (D20). Checks the notes (D63): a flow document cites each note, and a
 * document with fixed pages has none. Returns the Markdown tree with each
 * block replaced by a checked component, or throws one SourceCheckError with
 * every problem.
 */
export function parseSource(markdown: string, file: string, sourceDir: string, data: DataFile | undefined, type: DocumentType): Root {
  const tree = parseMarkdown(markdown);
  // Before the replacement below: a checked component no longer exposes its body as children.
  const rawHtml = findRawHtml(tree, file);
  const addresses = [...findAddressProblems(tree, file, { checkedBy: "pictures" }), ...checkPictures(tree, file, sourceDir)];
  const notes = type.pageModel === "flow" ? checkNotes(tree, markdown, file) : rejectNotes(tree, markdown, file, type.name);
  // D22, D24: a cover is a full page of a flow document; on fixed pages it is the one reason given.
  if (type.pageModel !== "flow") {
    const covers = rejectCovers(tree, file, type.name);
    if (covers.length > 0) throw new SourceCheckError([], covers, []);
  }
  const at = checkComponents(tree, markdown, file, data);
  const references = [...at.references, ...notes, ...addresses];
  if (at.problems.length + references.length + rawHtml.length > 0) throw new SourceCheckError(at.problems, references, rawHtml);
  return tree;
}

/** Parses Markdown with the component forms, unchecked. A deck (src/deck.ts) reads its slides from this tree. */
export function parseMarkdown(markdown: string): Root {
  return parser.parse(markdown);
}

/**
 * Checks every component and data reference below node and replaces each in
 * place, as parseSource does; returns the problems instead of throwing.
 * options.written turns a slice of markdown back into the text the author
 * wrote, when markdown is a rewritten copy of it (src/cover.ts escapes the
 * front matter); a text directive is quoted and read through it.
 */
export function checkComponents(
  node: Nodes,
  markdown: string,
  file: string,
  data: DataFile | undefined,
  options: { titleRegion?: boolean; chartRegion?: boolean; written?: (slice: string) => string } = {},
): Pick<Walk, "problems" | "references"> {
  const at: Walk = { markdown, file, data, titleRegion: options.titleRegion === true, chartRegion: options.chartRegion === true, written: options.written ?? ((slice) => slice), problems: [], references: [] };
  // Before the replacement below: it turns each checked block into a component.
  findOpenBlocks(node, true, at);
  replaceChildren(node, at, false, true);
  return at;
}

/** A located problem with its reason: "file:line: reason". A failed data reference in running text is one. */
export type ReferenceProblem = SourceLocation & { reason: string };

type ContainerDirective = Extract<RootContent, { type: "containerDirective" }>;
type TextDirective = Extract<RootContent, { type: "textDirective" }>;
type LeafDirective = Extract<RootContent, { type: "leafDirective" }>;

/** What the walk over the tree reads and the problems it collects. */
type Walk = {
  markdown: string;
  file: string;
  data: DataFile | undefined;
  /** A slide title region (src/deck.ts): its own paragraphs are the slide title. */
  titleRegion: boolean;
  /** The region of the chart slide layout (src/deck.ts, D81): its bar chart's takeaway is the slide title, so a label may stand above the chart block. */
  chartRegion: boolean;
  /** A slice of markdown as the author wrote it (see checkComponents). */
  written: (slice: string) => string;
  problems: LocatedProblem[];
  references: ReferenceProblem[];
};

/** Fails a build. Its message holds one line per problem, in source order. */
export class SourceCheckError extends FolioError {
  constructor(problems: readonly LocatedProblem[], references: readonly ReferenceProblem[], rawHtml: readonly RawHtmlPlace[]) {
    const lines = [
      ...problems.map((p) => ({ line: p.line, text: formatProblem(p) })),
      ...references.map((p) => ({ line: p.line, text: `${p.file}:${p.line}: ${p.reason}` })),
      ...rawHtml.map((p) => ({ line: p.line, text: formatRawHtml(p) })),
    ];
    super(lines.sort((a, b) => a.line - b.line).map((l) => l.text).join("\n"));
  }
}

/**
 * inTitle: node is a heading or a slide title, or sits inside one; a mark
 * (:mark[words]) is allowed there only. isTop: node is the node that
 * checkComponents was given.
 */
function replaceChildren(node: Nodes, walk: Walk, inTitle: boolean, isTop: boolean): void {
  if (!("children" in node)) return;
  // Each replacement below is valid where the original node stood.
  const children = node.children as RootContent[];
  const paragraphsAreTitles = isTop && walk.titleRegion;
  children.forEach((child, i) => {
    const label = labelOf(child);
    if (label !== undefined) {
      children[i] = placeLabel(child, label, isAboveTitle(children[i + 1], paragraphsAreTitles, isTop && walk.chartRegion), walk);
      return;
    }
    const childInTitle = inTitle || isTitle(child, paragraphsAreTitles);
    replaceChildren(child, walk, childInTitle, false);
    children[i] = replace(child, walk, childInTitle);
  });
}

/** Whether a node is a title: a heading, or a paragraph of a slide title region. */
function isTitle(node: RootContent | undefined, paragraphsAreTitles: boolean): boolean {
  return node?.type === "heading" || (paragraphsAreTitles && node?.type === "paragraph");
}

/**
 * Whether a label stands above a title: the next node is a heading, a slide
 * title paragraph that is not a label itself, or the bar chart block on a
 * chart slide (D81).
 */
function isAboveTitle(next: RootContent | undefined, paragraphsAreTitles: boolean, chartRegion: boolean): boolean {
  if (next === undefined) return false;
  return (isTitle(next, paragraphsAreTitles) && labelOf(next) === undefined) || (chartRegion && isChartBlock(next));
}

const isChartBlock = (node: RootContent) => node.type === "code" && node.lang === barChart.name;

/** The label directive of a paragraph that holds a label and nothing else, if it is one. */
function labelOf(node: RootContent): TextDirective | undefined {
  if (node.type !== "paragraph") return undefined;
  const parts = node.children.filter((child) => !(child.type === "text" && child.value.trim() === ""));
  const [only] = parts;
  return parts.length === 1 && only?.type === "textDirective" && only.name === label.name ? only : undefined;
}

/**
 * Ticket #29: a label stands on its own line directly above a heading, or
 * above the title in a slide title region. There it becomes the label
 * component; anywhere else it is a located problem.
 */
function placeLabel(paragraph: RootContent, directive: TextDirective, aboveTitle: boolean, walk: Walk): RootContent {
  replaceChildren(directive, walk, false, false);
  const words = inlineWords(directive, walk, aboveTitle ? undefined : LABEL_PLACE);
  if (words === undefined) return paragraph;
  const component: ComponentNode = { type: "folioComponent", name: label.name, content: { fields: {}, body: [words] }, position: paragraph.position };
  return component;
}

/** Where a label may stand, as the reason of a misplaced one. */
const LABEL_PLACE = "write a label on its own line, directly above a heading or a slide title";
const MARK_PLACE = "a mark is allowed only in a heading or a slide title";

/**
 * The words of an inline component (:label[words], :mark[words]) as one
 * paragraph, or undefined after a located problem: the given misplaced
 * reason, or a written form with no words or with {attributes}.
 */
function inlineWords(node: TextDirective, walk: Walk, misplaced: string | undefined): Paragraph | undefined {
  const written = walk.written(sourceText(node, walk.markdown));
  const problem = (reason: string) => walk.references.push({ file: walk.file, line: lineOf(node), reason: `${node.name} \`${written}\`: ${reason}` });
  if (!(written.startsWith(`:${node.name}[`) && written.endsWith("]") && hasWords(node))) {
    problem(`write :${node.name}[words], with words and no {attributes}`);
    return undefined;
  }
  if (misplaced === undefined) return { type: "paragraph", children: node.children, position: node.position };
  problem(misplaced);
  return undefined;
}

/** Whether a node holds text other than white space (#57: `:label[ ]` holds none). */
function hasWords(node: Nodes): boolean {
  if ("value" in node && typeof node.value === "string" && node.value.trim() !== "") return true;
  return "children" in node && node.children.some((child) => hasWords(child));
}

function replace(node: RootContent, walk: Walk, inTitle: boolean): RootContent {
  switch (node.type) {
    case "containerDirective":
      return replaceNamedBlock(node, walk);
    // A fenced block names a component only when its tag is a fenced
    // component's name; any other tag stays an ordinary code block.
    case "code":
      return replaceCode(node, walk);
    case "textDirective":
      return replaceTextDirective(node, walk, inTitle);
    case "leafDirective":
      return replaceLeafDirective(node, walk);
    case "table":
      return replaceTable(node, walk);
    default:
      return node;
  }
}

const lineOf = (node: Nodes) => node.position?.start.line ?? 1;

function replaceCode(node: Code, walk: Walk): RootContent {
  const definition = node.lang ? componentOfForm("fenced", node.lang) : undefined;
  return definition === undefined ? node : fencedComponent(node, definition, walk.file, walk.data, walk.problems);
}
const attributesOf = (node: ContainerDirective) => node.attributes ?? {};

/** Whether a container's first child is its [label] paragraph. */
function isDirectiveLabel(node: RootContent | undefined): boolean {
  return node?.type === "paragraph" && node.data?.directiveLabel === true;
}

function replaceNamedBlock(node: ContainerDirective, walk: Walk): RootContent {
  const { file, problems } = walk;
  const at: SourceLocation = { file, line: lineOf(node) };
  const definition = componentOfForm("named-block", node.name);
  if (definition === undefined) {
    problems.push({ ...at, component: node.name, reason: `unknown component (known: ${namesOfForm("named-block").join(", ")})` });
    return node;
  }
  const [first, ...rest] = node.children;
  const hasLabel = isDirectiveLabel(first);
  if (hasLabel) problems.push({ ...at, component: node.name, field: "label", reason: "a named block takes no [label]" });
  const checked = checkFields(definition, attributesOf(node), walk.data);
  if (!checked.ok) {
    problems.push(...checked.problems.map((p) => ({ ...at, ...p })));
    return node;
  }
  const body: MarkdownBody = hasLabel ? rest : node.children;
  // D102: an empty callout prints nothing on a page but its type word in the PowerPoint copy; it fails here, at its line.
  if (definition === callout && body.length === 0) {
    problems.push({ ...at, component: node.name, reason: "the body is empty (write the note or warning between the opening and closing ::: lines)" });
    return node;
  }
  const component: ComponentNode = { type: "folioComponent", name: node.name, content: { fields: checked.values, body }, position: node.position };
  return component;
}

/**
 * Only the block form names a component. A colon in prose such as "Note:this"
 * parses as a text directive; it goes back to the text the author wrote.
 * The exceptions are a data reference, :data[key] (D20), and the inline
 * components :label[words] and :mark[words] (#29).
 */
function replaceTextDirective(node: TextDirective, walk: Walk, inTitle: boolean): RootContent {
  const written = walk.written(sourceText(node, walk.markdown));
  if (isInlineComponent(node, written)) return replaceInline(node, walk, inTitle, written);
  if (node.name !== TEXT_REFERENCE_NAME || written === `:${TEXT_REFERENCE_NAME}`) return { type: "text", value: written, position: node.position };
  return replaceDataReference(node, walk, written);
}

/** :label[...] or :mark[...], not the bare name. */
function isInlineComponent(node: TextDirective, written: string): boolean {
  return (node.name === label.name || node.name === mark.name) && written !== `:${node.name}`;
}

/** Ticket #29. A label in its place was taken by replaceChildren, so a label here is misplaced. */
function replaceInline(node: TextDirective, walk: Walk, inTitle: boolean, written: string): RootContent {
  const misplaced = node.name === label.name ? LABEL_PLACE : inTitle ? undefined : MARK_PLACE;
  const words = inlineWords(node, walk, misplaced);
  if (words === undefined) return { type: "text", value: written, position: node.position };
  const component: ComponentNode = { type: "folioComponent", name: node.name, content: { fields: {}, body: [words] }, position: node.position };
  return component;
}

/** The key of a well-formed :data[key], or undefined. */
function referenceKey(written: string): string | undefined {
  return written.startsWith(`:${TEXT_REFERENCE_NAME}[`) && written.endsWith("]") ? written.slice(TEXT_REFERENCE_NAME.length + 2, -1).trim() : undefined;
}

function replaceDataReference(node: TextDirective, walk: Walk, written: string): RootContent {
  return { type: "text", value: dataReferenceText(written, { file: walk.file, line: lineOf(node) }, walk.data, walk.references), position: node.position };
}

/**
 * D20: the text of a :data[key] reference as written: the key's value, or the
 * written form after a problem at its place (a malformed reference, a missing key).
 * Speaker notes (src/speaker-notes.ts) read their references through it too.
 */
export function dataReferenceText(written: string, at: SourceLocation, data: DataFile | undefined, references: ReferenceProblem[]): string {
  const key = referenceKey(written);
  if (key === undefined) {
    references.push({ ...at, reason: `data reference \`${written}\`: write :${TEXT_REFERENCE_NAME}[key], with a key and no {attributes}` });
    return written;
  }
  const found = lookupKey(data, key);
  if (!found.ok) references.push({ ...at, reason: found.reason });
  return found.ok ? found.value : written;
}

/** D105: what a table cell may hold; a data reference is plain text by now. Raw HTML has its own reason (D15). */
const CELL_INLINES = new Set(["text", "strong", "emphasis", "html"]);
/** What an author calls each other inline node in a cell. */
const INLINE_WORDS: Readonly<Record<string, string>> = { link: "a link", linkReference: "a link", image: "an image", imageReference: "an image", inlineCode: "code", break: "a line break", footnoteReference: "a note marker", folioComponent: "a component" };

/**
 * D103, D105: a pipe table becomes the data table. Each cell holds plain
 * text, bold, italic and :data[key] only; a column with no alignment marker
 * whose body cells are all numbers aligns right. Runs after its cells were
 * replaced, so a data reference is its value.
 */
function replaceTable(node: Table, walk: Walk): RootContent {
  for (const row of node.children) for (const cell of row.children) reportCellInlines(cell, walk);
  const [header, ...body] = node.children as [TableRow, ...TableRow[]];
  const aligned: Table = { ...node, align: columnAlignment(node), children: [header, ...body.map(markNumberCells)] };
  const component: ComponentNode = { type: "folioComponent", name: dataTable.name, content: { fields: {}, body: [aligned] }, position: node.position };
  return component;
}

/** D105: the alignment of each column: its marker, or right for an unmarked column of numbers. A pipe table always has its header row. */
function columnAlignment(node: Table): AlignType[] {
  const [header, ...body] = node.children as [TableRow, ...TableRow[]];
  return header.children.map((_, i) => node.align?.[i] ?? numberAlignment(body, i));
}

/** styles/gulf/DESIGN.md "Data table": a body cell that holds a number gets the number class, so it does not wrap. */
function markNumberCells(row: TableRow): TableRow {
  const children = row.children.map((cell) =>
    TABLE_NUMBER.test(plainText(cell).trim()) ? { ...cell, data: { ...cell.data, hProperties: { ...cell.data?.hProperties, className: [NUMBER_CELL_CLASS] } } } : cell,
  );
  return { ...row, children };
}

/** Right when every body cell of the column is a number, else no alignment. */
function numberAlignment(body: readonly TableRow[], column: number): AlignType {
  return body.length > 0 && body.every((row) => TABLE_NUMBER.test(plainText(row.children[column]).trim())) ? "right" : null;
}

/** What an author calls an inline node a cell does not allow, or undefined when a cell allows it. */
function disallowedWords(type: string): string | undefined {
  return CELL_INLINES.has(type) ? undefined : (INLINE_WORDS[type] ?? type);
}

/** One problem per inline node in a cell that D105 does not allow, at its line. */
function reportCellInlines(node: Nodes, walk: Walk): void {
  if (!("children" in node)) return;
  for (const child of node.children) {
    const words = disallowedWords(child.type);
    if (words !== undefined) walk.references.push({ file: walk.file, line: lineOf(child), reason: `data table: a cell holds ${words}; a cell holds plain text, bold, italic and :data[key] only` });
    else reportCellInlines(child, walk);
  }
}

/** The text of a node and every node below it. */
function plainText(node: Nodes | undefined): string {
  if (node === undefined) return "";
  if ("value" in node && typeof node.value === "string") return node.value;
  return "children" in node ? node.children.map((child) => plainText(child)).join("") : "";
}

/**
 * Two colons make a one-line block. With a named block's name it is a
 * named block opened with one colon too few, not prose.
 */
function replaceLeafDirective(node: LeafDirective, walk: Walk): RootContent {
  if (componentOfForm("named-block", node.name) !== undefined) {
    walk.problems.push({ file: walk.file, line: lineOf(node), component: node.name, reason: `opens with two colons: a named block opens with three, :${sourceText(node, walk.markdown)}` });
    return node;
  }
  const paragraph: Paragraph = { type: "paragraph", children: [{ type: "text", value: sourceText(node, walk.markdown) }], position: node.position };
  return paragraph;
}

/**
 * Reports each block below node that is left open, on its opening line, and
 * each block nested with too many colons (#47, #57). The parser ends a block
 * at the first line of at least as many colons as its opening line, even
 * inside a nested block or a code block, so it alone cannot tell:
 * - an inner block with more colons than the block around it can never be
 *   closed: that line closes the outer block first. It is wrong nesting.
 * - an inner block with as many colons was written as the next block after
 *   an open one: the outer block is left open, and the inner block has the
 *   closing line the outer one took (case "three callouts, the last closed").
 * - an inner block with fewer colons is closed only by its own line.
 * closed: whether node has its closing line. checkComponents does not check
 * its own node (a deck region is checked by src/deck.ts with isLeftOpen).
 */
function findOpenBlocks(node: Nodes, closed: boolean, walk: Walk): void {
  if (!("children" in node)) return;
  const around = node.type === "containerDirective" ? closingFence(node, walk.markdown) : undefined;
  for (const child of node.children) {
    if (child.type === "containerDirective") checkBlock(child, around, closed, walk);
    else findOpenBlocks(child, true, walk);
  }
}

/** One block of findOpenBlocks, then the blocks below it. around: the closing line of the block around it, if any. */
function checkBlock(child: ContainerDirective, around: string | undefined, closed: boolean, walk: Walk): void {
  const fence = closingFence(child, walk.markdown);
  if (around !== undefined && fence.length > around.length) {
    walk.problems.push({ ...blockAt(child, walk), reason: `opens with ${fence} inside a block that opens with ${around}: a named block inside another needs fewer colons than the block around it` });
    findOpenBlocks(child, true, walk);
    return;
  }
  const sameFence = around?.length === fence.length;
  const childClosed = sameFence ? closed : isClosed(child, walk.markdown);
  reportUnclosed(child, fence, childClosed, !sameFence && endsOnColonLine(child, fence, walk.markdown), walk);
  findOpenBlocks(child, childClosed, walk);
}

const blockAt = (child: ContainerDirective, walk: Walk) => ({ file: walk.file, line: lineOf(child), component: child.name });

/**
 * A block with no closing line of its own, and a code block that its closing
 * line cut. endsOnColons: the block's last line is a line of colons. When an
 * outer block's longer closing line ends it inside its last code block, that
 * code block holds the line, so isClosed sees no closing line; the cut code
 * block is then the one reason (#81).
 */
function reportUnclosed(child: ContainerDirective, fence: string, childClosed: boolean, endsOnColons: boolean, walk: Walk): void {
  const { markdown } = walk;
  const cut = cutCodeBlock(child, markdown);
  const cutByOuter = !childClosed && endsOnColons && cut !== undefined;
  if ((!childClosed && !cutByOuter) || endsInSameFence(child, markdown)) walk.problems.push({ ...blockAt(child, walk), reason: `has no closing ${fence} line: a named block ends with a line of ${fence}` });
  if ((childClosed || cutByOuter) && cut !== undefined) walk.problems.push({ ...blockAt(child, walk), line: cut.line, reason: `the code block has no closing line before the line of colons on line ${cut.colonsLine}, which ends the named block: a line of colons ends a named block inside a code block too, so close the code block before that line, or give this block more colons than that line and each block around it more colons than the block it holds` });
}

/**
 * Whether a deck region or a notes block is left open: it has no closing
 * line, or its last block has at least as many colons and took that line.
 * Unlike findOpenBlocks, a last block with more colons counts too (#57 fix
 * round 1): after an open region or notes block, the parser nests the next
 * slide in it, and that slide's region may open with more colons.
 */
export function isLeftOpen(node: ContainerDirective, markdown: string): boolean {
  return !isClosed(node, markdown) || lastBlockFence(node, markdown) >= closingFence(node, markdown).length;
}

/**
 * Whether the source line where the block ends is a line of at least as many
 * colons as fence. A block that an outer block's closing line ended inside a
 * code block ends at the start of that line, so its own text does not hold it.
 */
function endsOnColonLine(node: ContainerDirective, fence: string, markdown: string): boolean {
  const end = endOffset(node);
  const lineStart = markdown.lastIndexOf("\n", end - 1) + 1;
  const lineEnd = markdown.indexOf("\n", end);
  const line = markdown.slice(lineStart, lineEnd < 0 ? undefined : lineEnd).replace(/^[ \t>]*/, "").trim();
  return /^:+$/.test(line) && line.length >= fence.length;
}

/** True when the block's last block opens with as many colons as it does. */
function endsInSameFence(node: ContainerDirective, markdown: string): boolean {
  return lastBlockFence(node, markdown) === closingFence(node, markdown).length;
}

/** The colons of the block's last child when it is a block, or 0. */
function lastBlockFence(node: ContainerDirective, markdown: string): number {
  const last = node.children.at(-1);
  return last?.type === "containerDirective" ? closingFence(last, markdown).length : 0;
}

/**
 * A fenced code block at the end of the closed block, as its last child or
 * the last child of its last list item, that has no closing fence: the
 * block's closing line was a line of the code block. Its code line and the
 * line of colons, or undefined. A list item's code is indented by up to three
 * spaces, and such a colon line still ends the block (#57 fix round 1). A
 * block quote is not read: its lines start with ">", so a colon line in a
 * quoted code block does not end the block.
 */
export function cutCodeBlock(node: ContainerDirective, markdown: string): { line: number; colonsLine: number } | undefined {
  const last = lastCode(node);
  if (last === undefined || !hasNoClosingFence(last, markdown)) return undefined;
  return { line: lineOf(last), colonsLine: node.position?.end.line ?? 1 };
}

/** The code block that is the block's last child, or the last child of its last list item. */
function lastCode(node: ContainerDirective): Code | undefined {
  let last: Nodes | undefined = node.children.at(-1);
  while (last !== undefined && (last.type === "list" || last.type === "listItem")) last = last.children.at(-1);
  return last?.type === "code" ? last : undefined;
}

/** A code fence opening line, and a closing line; \x60 is the backtick. */
const OPEN_FENCE = /^\s*(\x60{3,}|~{3,})/;
const CLOSE_FENCE = /^(\x60+|~+)$/;

/** Whether a fenced code block lacks its closing fence: its last line is not a fence of its own kind and length. */
function hasNoClosingFence(code: Code, markdown: string): boolean {
  const [first = "", ...rest] = sourceText(code, markdown).split("\n");
  const open = OPEN_FENCE.exec(first)?.[1];
  if (open === undefined) return false;
  const closing = (rest.at(-1) ?? "").trim();
  return !(closing.startsWith(open) && CLOSE_FENCE.test(closing));
}

/** The line that closes a container: as many colons as its opening line has. */
export function closingFence(node: ContainerDirective, markdown: string): string {
  return /^\s*(:+)/.exec(sourceText(node, markdown))?.[1] ?? ":::";
}

/**
 * The parser ends a container with no closing line at the end of its parent,
 * so the tree alone cannot tell. The source can: a closed container's last
 * line is a fence of at least as many colons as its opening line, and that
 * line starts after its last child ends (a closing line that a nested block
 * took does not close it). The end of the file never closes a named block.
 */
function isClosed(node: ContainerDirective, markdown: string): boolean {
  const lastLine = sourceText(node, markdown).split("\n").at(-1) ?? "";
  const lastLineStart = endOffset(node) - lastLine.length;
  const lastChildEnd = endOffset(node.children.at(-1));
  const fence = lastLineFence(node, markdown);
  return lastChildEnd <= lastLineStart && /^:+$/.test(fence) && fence.length >= closingFence(node, markdown).length;
}

const endOffset = (node: Nodes | undefined) => node?.position?.end.offset ?? 0;

/**
 * The block's last source line without its container prefix. In a block
 * quote or a list item the line starts with quote marks, spaces or tabs, and
 * they need not line up with the opening line (">:::" closes "> :::name").
 */
function lastLineFence(node: ContainerDirective, markdown: string): string {
  return (sourceText(node, markdown).split("\n").at(-1) ?? "").replace(/^[ \t>]*/, "").trim();
}

function sourceText(node: RootContent, markdown: string): string {
  return markdown.slice(node.position?.start.offset ?? 0, node.position?.end.offset ?? 0);
}
