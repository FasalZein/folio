import type { Heading, Nodes, Root, RootContent } from "mdast";
import type { LocatedProblem } from "./components/check";
import { cover, COVER_TILES_MAX } from "./components/cover";
import type { ComponentNode } from "./components/definition";
import { checkComponents, parseMarkdown, SourceCheckError, type ReferenceProblem } from "./components/named-block";
import { plainText } from "./contents";
import type { DataFile } from "./data-file";
import type { FrontMatter } from "./front-matter";
import { findRawHtml, type RawHtmlPlace } from "./raw-html";
import { NOT_IN_TITLE } from "./picture";
import { findAddressProblems } from "./source-addresses";

// Ticket #31 (D18, D24, D78): the cover's text. The title comes from the
// front matter and may mark words (:mark[words], D77). The label at the top
// of the panel and the meta line at its foot come from the cover block, or
// else from the front matter: the confidentiality mark, and date · status ·
// version.

/** The separator between the parts of the default meta line. */
const META_SEPARATOR = " · ";

/** The front matter title as a checked heading, and as plain text for the page furniture. */
export type Title = { heading: Heading; text: string };

type Problems = { problems: LocatedProblem[]; references: ReferenceProblem[]; rawHtml: RawHtmlPlace[] };

const atProblemLine = <P extends { line: number }>(items: readonly P[], line: number): P[] => items.map((item) => ({ ...item, line }));

// A text directive (:name[words]{attributes}) in a title or a value. Its
// words cannot hold a "]" (src/components/named-block.ts reads them the same way).
const DIRECTIVE = /:[a-z][a-z-]*\[[^\]]*\](?:\{[^}]*\})?/g;
const PUNCTUATION = /[!-/:-@[-`{-~]/g;
const ESCAPED = /\\([!-/:-@[-`{-~])/g;
const escape = (text: string) => text.replace(PUNCTUATION, "\\$&");
const unescape = (text: string) => text.replace(ESCAPED, "$1");

/** Maps the text outside each text directive and the words inside it; the directive's name, brackets and attributes stay. */
function mapDirectiveText(text: string, map: (part: string) => string): string {
  let out = "";
  let from = 0;
  for (const match of text.matchAll(DIRECTIVE)) {
    const directive = match[0];
    const open = directive.indexOf("[");
    const close = directive.indexOf("]");
    out += map(text.slice(from, match.index)) + directive.slice(0, open + 1) + map(directive.slice(open + 1, close)) + directive.slice(close);
    from = match.index + directive.length;
  }
  return out + map(text.slice(from));
}

/**
 * Writes front matter text so that Markdown reads it as written: every
 * punctuation mark is escaped, so "Issue #" keeps its "#" and "*draft*"
 * its stars. Only the text directives stay directives (D77, D78), with
 * their words escaped the same way.
 */
const asWritten = (text: string) => mapDirectiveText(text, escape);

/**
 * The inverse of asWritten, for a slice of its output: the check quotes a
 * directive and reads a data key from the source text, and the author wrote
 * ":mark[1.2]", not ":mark[1\\.2]" (#62). Every punctuation mark asWritten
 * escaped carries one backslash, so removing one before each gives the text back.
 */
const fromWritten = (markdown: string) => mapDirectiveText(markdown, unescape);

/**
 * Checks front matter text at one source line: each text directive is
 * checked in its place, and in the title raw HTML and link or image
 * addresses fail as they do in the body (D15, D17). A title is a heading, so a mark is
 * allowed in it; any other value is a paragraph, where a mark or a label
 * fails (D77). Returns the problems and the tree of the text as written.
 */
function checkText(text: string, asTitle: boolean, file: string, line: number, data: DataFile | undefined): Problems & { tree: Root } {
  const prefix = asTitle ? "# " : "";
  const markdown = prefix + asWritten(text);
  const tree = parseMarkdown(markdown);
  const checked = checkComponents(tree, markdown, file, data, { written: fromWritten });
  // Only the title is read as Markdown (for its mark), so only the title gets
  // the body's raw HTML and address checks: the other values print as
  // written, so "<restricted>" or "[v2](notes)" in them is text.
  const raw = asTitle ? parseMarkdown(prefix + text) : undefined;
  return {
    tree,
    problems: atProblemLine(checked.problems, line),
    references: atProblemLine([...checked.references, ...(raw === undefined ? [] : findAddressProblems(raw, file, NOT_IN_TITLE))], line),
    rawHtml: raw === undefined ? [] : atProblemLine(findRawHtml(raw, file), line),
  };
}

/**
 * A heading is one line, so the line breaks of a title (a YAML block, or a
 * quoted title with "\n") fold into one space, as a soft line break in body
 * text prints as a space (#41). A tab or a run of spaces folds the same way
 * (#62): the cover prints its title with break-spaces, so a tab would stay a
 * tab there and drop out of the bookmark ("One Twothree").
 */
// ASCII white space only: a no-break or thin space the author wrote stays (#62 review).
const oneLine = (text: string) => text.replace(/[ \t\r\n]+/g, " ").trim();

const NO_PROBLEMS = (): Problems => ({ problems: [], references: [], rawHtml: [] });

function add(into: Problems, from: Problems): void {
  into.problems.push(...from.problems);
  into.references.push(...from.references);
  into.rawHtml.push(...from.rawHtml);
}

function throwIfAny(found: Problems): void {
  if (found.problems.length + found.references.length + found.rawHtml.length > 0) throw new SourceCheckError(found.problems, found.references, found.rawHtml);
}

/** The front matter values that print as text: the cover's defaults and the page furniture. */
const VALUE_KEYS = ["date", "status", "version", "confidentiality"] as const;

/**
 * Reads the front matter title as a level 1 heading, so that a mark in it
 * (D77) is checked like a mark in any heading, and checks the other printed
 * values, where a mark or a label fails. Each problem names the line of its
 * key. The title prints as written; the plain text has each mark's words in place.
 */
export function readTitle(frontMatter: FrontMatter, keyLines: ReadonlyMap<string, number>, file: string, data: DataFile | undefined): Title {
  const found = NO_PROBLEMS();
  const lineOf = (key: string) => keyLines.get(key) ?? 1;
  const title = checkText(oneLine(frontMatter.title), true, file, lineOf("title"), data);
  add(found, title);
  for (const key of VALUE_KEYS) {
    const value = frontMatter[key];
    if (value !== undefined) add(found, checkText(value, false, file, lineOf(key), data));
  }
  throwIfAny(found);
  const [heading] = title.tree.children;
  // A "# " line always parses as one heading.
  if (heading?.type !== "heading") throw new Error("the title did not parse as a heading");
  // The title text sits on the line of the title key: the overflow check names that line.
  atLine(heading, lineOf("title"));
  return { heading, text: plainText(heading) };
}

/** Moves a node and everything in it to one source line. */
function atLine(node: Nodes, line: number): void {
  node.position = { start: { line, column: 1 }, end: { line, column: 1 } };
  if (node.type === "folioComponent") for (const child of node.content.body) atLine(child, line);
  if ("children" in node) for (const child of node.children) atLine(child, line);
}

const isCover = (node: RootContent): node is ComponentNode => node.type === "folioComponent" && node.name === cover.name;

/** The fields of a checked cover block. */
type CoverFields = { label?: string; meta?: string; items?: unknown[] };

/**
 * Checks each cover block: D24, a cover opens the document, so it is the
 * first block of the body; DESIGN.md, its tiles are one row of at most three;
 * D77, its label and meta line are text, where a mark or a label fails.
 */
export function checkCovers(tree: Root, file: string, data: DataFile | undefined): void {
  const found = NO_PROBLEMS();
  tree.children.forEach((node, i) => {
    if (!isCover(node)) return;
    const line = node.position?.start.line ?? 1;
    if (i > 0) found.references.push({ file, line, reason: `component "${cover.name}": a cover must be the first block of the body` });
    add(found, checkCoverFields(node.content.fields as CoverFields, file, line, data));
  });
  throwIfAny(found);
}

/** The problems of one cover's fields: more tiles than one row holds, and a mark or a label in its label or meta line. */
function checkCoverFields(fields: CoverFields, file: string, line: number, data: DataFile | undefined): Problems {
  const found = NO_PROBLEMS();
  const tiles = fields.items?.length ?? 0;
  if (tiles > COVER_TILES_MAX) found.problems.push({ file, line, component: cover.name, field: "items", reason: `${tiles} items; a cover has a row of at most ${COVER_TILES_MAX} tiles` });
  for (const text of [fields.label, fields.meta]) if (text !== undefined) add(found, checkText(text, false, file, line, data));
  return found;
}

/** Fills the body of the cover component from the front matter and the block's label and meta fields. The cover renderer reads this body (src/components/cover.ts). */
export function fillCover(tree: Root, frontMatter: FrontMatter, title: Title): void {
  const meta = [frontMatter.date, frontMatter.status, frontMatter.version].filter((part): part is string => part !== undefined).join(META_SEPARATOR);
  for (const node of tree.children.filter(isCover)) {
    const fields = node.content.fields as CoverFields;
    node.content.body = [
      { type: "paragraph", children: [{ type: "text", value: fields.label ?? frontMatter.confidentiality }] },
      title.heading,
      { type: "paragraph", children: [{ type: "text", value: fields.meta ?? meta }] },
    ];
  }
}
