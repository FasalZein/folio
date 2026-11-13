import type { Nodes, Paragraph, Root, RootContent } from "mdast";
import { gfmFootnoteFromMarkdown } from "mdast-util-gfm-footnote";
import { gfmFootnote } from "micromark-extension-gfm-footnote";
import remarkDirective from "remark-directive";
import remarkParse from "remark-parse";
import { unified, type Processor } from "unified";
import { lookupKey, TEXT_REFERENCE_NAME, type DataFile } from "../data-file";
import type { DocumentType } from "../document-types";
import { FolioError } from "../errors";
import { checkNotes, rejectNotes } from "../notes";
import { findRawHtml, formatRawHtml, type RawHtmlPlace } from "../raw-html";
import { findAddressProblems } from "../source-addresses";
import { checkFields, formatProblem, type LocatedProblem, type SourceLocation } from "./check";
import type { ComponentNode, MarkdownBody } from "./definition";
import { fencedComponent } from "./fenced-block";
import { componentOfForm, namesOfForm } from "./index";
import { rejectCovers } from "./cover";
import { label } from "./label";
import { mark } from "./mark";

// D16: components that hold text are named blocks with attributes
// (:::callout{type="warning"} ... :::), parsed with generic directives.
// D63: notes use the Markdown footnote form, read with the GFM footnote
// extension alone, not the whole of GFM: remark-gfm would also turn on
// tables, strikethrough, task lists and autolinks, which no ticket asks for.
const parser = unified().use(remarkParse).use(remarkDirective).use(remarkFootnotes);

function remarkFootnotes(this: Processor) {
  const data = this.data();
  (data.micromarkExtensions ??= []).push(gfmFootnote());
  (data.fromMarkdownExtensions ??= []).push(gfmFootnoteFromMarkdown());
}

/**
 * Parses a document source, rejects raw HTML (D15), images and link
 * addresses that are not allowed (src/source-addresses.ts), and checks every named
 * block and fenced component block against its component's schema (D17).
 * Replaces each data reference in running text with its value from the data
 * file (D20). Checks the notes (D63): a flow document cites each note, and a
 * document with fixed pages has none. Returns the Markdown tree with each
 * block replaced by a checked component, or throws one SourceCheckError with
 * every problem.
 */
export function parseSource(markdown: string, file: string, data: DataFile | undefined, type: DocumentType): Root {
  const tree = parseMarkdown(markdown);
  // Before the replacement below: a checked component no longer exposes its body as children.
  const rawHtml = findRawHtml(tree, file);
  const addresses = findAddressProblems(tree, file);
  const notes = type.pageModel === "flow" ? checkNotes(tree, markdown, file) : rejectNotes(tree, markdown, file, type.name);
  // D22, D24: a cover is a full page of a flow document; on fixed pages it is the one reason given.
  if (type.pageModel !== "flow") {
    const covers = rejectCovers(tree, file, type.name);
    if (covers.length > 0) throw new SourceCheckError([], covers, []);
  }
  const at = checkComponents(tree, markdown, file, data);
  const references = [...at.references, ...notes, ...addresses];
  if (at.problems.length > 0 || references.length > 0 || rawHtml.length > 0) throw new SourceCheckError(at.problems, references, rawHtml);
  return tree;
}

/** Parses Markdown with the component forms, unchecked. A deck (src/deck.ts) reads its slides from this tree. */
export function parseMarkdown(markdown: string): Root {
  return parser.parse(markdown);
}

/**
 * Checks every component and data reference below node and replaces each in
 * place, as parseSource does; returns the problems instead of throwing.
 */
export function checkComponents(node: Nodes, markdown: string, file: string, data: DataFile | undefined, options: { titleRegion?: boolean } = {}): Pick<Walk, "problems" | "references"> {
  const at: Walk = { markdown, file, data, titleRegion: options.titleRegion === true, problems: [], references: [] };
  // Before the replacement below: it turns each checked block into a component.
  findOpenBlocks(node, false, at);
  replaceChildren(node, at, false, true);
  return at;
}

/** A located problem with its reason: "file:line: reason". A failed data reference in running text is one. */
export type ReferenceProblem = SourceLocation & { reason: string };

type ContainerDirective = Extract<RootContent, { type: "containerDirective" }>;
type TextDirective = Extract<RootContent, { type: "textDirective" }>;

/** What the walk over the tree reads and the problems it collects. */
type Walk = {
  markdown: string;
  file: string;
  data: DataFile | undefined;
  /** A slide title region (src/deck.ts): its own paragraphs are the slide title. */
  titleRegion: boolean;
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
      const next = children[i + 1];
      const aboveTitle = next?.type === "heading" || (paragraphsAreTitles && next?.type === "paragraph" && labelOf(next) === undefined);
      children[i] = placeLabel(child, label, aboveTitle, walk);
      return;
    }
    const childInTitle = inTitle || child.type === "heading" || (paragraphsAreTitles && child.type === "paragraph");
    replaceChildren(child, walk, childInTitle, false);
    children[i] = replace(child, walk, childInTitle);
  });
}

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
  const written = sourceText(node, walk.markdown);
  const problem = (reason: string) => walk.references.push({ file: walk.file, line: node.position?.start.line ?? 1, reason: `${node.name} \`${written}\`: ${reason}` });
  const wellFormed = written.startsWith(`:${node.name}[`) && written.endsWith("]") && node.children.length > 0;
  if (!wellFormed) problem(`write :${node.name}[words], with words and no {attributes}`);
  else if (misplaced !== undefined) problem(misplaced);
  return wellFormed && misplaced === undefined ? { type: "paragraph", children: node.children, position: node.position } : undefined;
}

function replace(node: RootContent, walk: Walk, inTitle: boolean): RootContent {
  const { markdown, file, problems } = walk;
  switch (node.type) {
    case "containerDirective": {
      const at: SourceLocation = { file, line: node.position?.start.line ?? 1 };
      const definition = componentOfForm("named-block", node.name);
      if (definition === undefined) {
        problems.push({ ...at, component: node.name, reason: `unknown component (known: ${namesOfForm("named-block").join(", ")})` });
        return node;
      }
      const [first, ...rest] = node.children;
      const hasLabel = first?.type === "paragraph" && first.data?.directiveLabel === true;
      if (hasLabel) problems.push({ ...at, component: node.name, field: "label", reason: "a named block takes no [label]" });
      const checked = checkFields(definition, node.attributes ?? {}, walk.data);
      if (!checked.ok) {
        problems.push(...checked.problems.map((p) => ({ ...at, ...p })));
        return node;
      }
      const body: MarkdownBody = hasLabel ? rest : node.children;
      const component: ComponentNode = { type: "folioComponent", name: node.name, content: { fields: checked.values, body }, position: node.position };
      return component;
    }
    // A fenced block names a component only when its tag is a fenced
    // component's name; any other tag stays an ordinary code block.
    case "code": {
      const definition = node.lang ? componentOfForm("fenced", node.lang) : undefined;
      return definition === undefined ? node : fencedComponent(node, definition, file, walk.data, problems);
    }
    // Only the block form names a component. A colon in prose such as "Note:this"
    // parses as a text directive; it goes back to the text the author wrote.
    // The exceptions are a data reference, :data[key] (D20), and the inline
    // components :label[words] and :mark[words] (#29).
    case "textDirective": {
      const written = sourceText(node, markdown);
      // Ticket #29. A label in its place was taken by replaceChildren, so a label here is misplaced.
      if ((node.name === label.name || node.name === mark.name) && written !== `:${node.name}`) {
        const words = inlineWords(node, walk, node.name === label.name ? LABEL_PLACE : inTitle ? undefined : MARK_PLACE);
        if (words === undefined) return { type: "text", value: written, position: node.position };
        const component: ComponentNode = { type: "folioComponent", name: node.name, content: { fields: {}, body: [words] }, position: node.position };
        return component;
      }
      if (node.name !== TEXT_REFERENCE_NAME || written === `:${TEXT_REFERENCE_NAME}`) return { type: "text", value: written, position: node.position };
      const line = node.position?.start.line ?? 1;
      const key = written.startsWith(`:${TEXT_REFERENCE_NAME}[`) && written.endsWith("]") ? written.slice(TEXT_REFERENCE_NAME.length + 2, -1).trim() : undefined;
      if (key === undefined) {
        walk.references.push({ file, line, reason: `data reference \`${written}\`: write :${TEXT_REFERENCE_NAME}[key], with a key and no {attributes}` });
        return { type: "text", value: written, position: node.position };
      }
      const found = lookupKey(walk.data, key);
      if (!found.ok) walk.references.push({ file, line, reason: found.reason });
      return { type: "text", value: found.ok ? found.value : written, position: node.position };
    }
    // Two colons make a one-line block. With a named block's name it is a
    // named block opened with one colon too few, not prose.
    case "leafDirective": {
      if (componentOfForm("named-block", node.name) !== undefined) {
        const line = node.position?.start.line ?? 1;
        problems.push({ file, line, component: node.name, reason: `opens with two colons: a named block opens with three, :${sourceText(node, markdown)}` });
        return node;
      }
      const paragraph: Paragraph = { type: "paragraph", children: [{ type: "text", value: sourceText(node, markdown) }], position: node.position };
      return paragraph;
    }
    default:
      return node;
  }
}

/**
 * Reports each block below node that has no closing line, on its opening line.
 * One case moves the report to the outer block: when an open block is the last
 * block in an outer one and has at least as many colons, the outer block took
 * the closing line the author wrote for the inner one, so the outer block is
 * the one left open. checkComponents does not check its own node (a deck
 * region is checked by src/deck.ts), so that case needs a checked outer block.
 */
function findOpenBlocks(node: Nodes, nodeIsChecked: boolean, walk: Walk): void {
  if (!("children" in node)) return;
  for (const child of node.children) {
    if (child.type === "containerDirective") {
      const closedByOuter = nodeIsChecked && node.type === "containerDirective" && tookClosingLine(node, child, walk.markdown);
      const last = child.children.at(-1);
      const tookInner = last?.type === "containerDirective" && tookClosingLine(child, last, walk.markdown);
      if ((!isClosed(child, walk.markdown) && !closedByOuter) || tookInner) {
        const fence = closingFence(child, walk.markdown);
        walk.problems.push({ file: walk.file, line: child.position?.start.line ?? 1, component: child.name, reason: `has no closing ${fence} line: a named block ends with a line of ${fence}` });
      }
    }
    findOpenBlocks(child, child.type === "containerDirective", walk);
  }
}

/**
 * True when outer is closed by the line that inner, its open last block,
 * needed: that line has enough colons to close inner. A line with fewer
 * colons than inner's opening line was written for outer.
 */
function tookClosingLine(outer: ContainerDirective, inner: ContainerDirective, markdown: string): boolean {
  return (
    outer.children.at(-1) === inner &&
    isClosed(outer, markdown) &&
    !isClosed(inner, markdown) &&
    lastLineFence(outer, markdown).length >= closingFence(inner, markdown).length
  );
}

/** The line that closes a container: as many colons as its opening line has. */
function closingFence(node: ContainerDirective, markdown: string): string {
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
  const lastLineStart = (node.position?.end.offset ?? 0) - lastLine.length;
  const lastChildEnd = node.children.at(-1)?.position?.end.offset ?? 0;
  const fence = lastLineFence(node, markdown);
  return lastChildEnd <= lastLineStart && /^:+$/.test(fence) && fence.length >= closingFence(node, markdown).length;
}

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
