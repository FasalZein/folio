// The text of a deck in PowerPoint (D41, #79): a region's paragraphs as
// runs (bold, italic, links, marks), and every block that is not written
// natively as plain lines, with one notice per block.
import type { Nodes } from "mdast";
import type { FilledRegion } from "./deck";
import type { SlideParagraph, TextRun, ThemeColour } from "./deck-writer";
import { COMPONENTS } from "./components";
import { mark } from "./components/mark";
import { statRow } from "./components/stat-row";
import { ROLE_COLOUR, type Notice } from "./deck-pptx-type";
import type { SlideLayoutName } from "./slide-layouts";
import type { ComponentVariants } from "./style";

/** A soft line break (a paragraph written over two source lines) is a space, as in the HTML. */
export const softBreaks = (text: string) => text.replace(/[ \t]*\r?\n[ \t]*/g, " ");

/** The plain text of inline content. */
export function inlineText(node: Nodes): string {
  if (node.type === "text" || node.type === "inlineCode") return softBreaks(node.value);
  if (node.type === "break") return " ";
  // An inline component (a mark, #29) holds its words in its body.
  if (node.type === "folioComponent") return node.content.body.map(inlineText).join("");
  return "children" in node ? node.children.map(inlineText).join("") : "";
}

export type RunFormat = Omit<TextRun, "text">;
export const PLAIN: RunFormat = { bold: false, italic: false, link: undefined, lineBreakBefore: false };

/**
 * The target a link keeps in the PowerPoint file. A link to an anchor in the
 * document (#name) has no target there: it is written as its text.
 */
export const linkTarget = (url: string) => (url.startsWith("#") ? undefined : url);

/**
 * The format of the content inside node: bold (strong), italic (emphasis),
 * a link's target, or a mark's colour (#43). Other nodes keep the format.
 */
function innerFormat(node: Nodes, format: RunFormat, markColour: ThemeColour | undefined): RunFormat {
  if (node.type === "strong") return { ...format, bold: true };
  if (node.type === "emphasis") return { ...format, italic: true };
  if (node.type === "link") return { ...format, link: linkTarget(node.url) };
  if (node.type === "folioComponent") return markFormat(node.name, format, markColour);
  return format;
}

/** The format of an inline component's words: a mark's are in the mark's colour (#43). */
const markFormat = (name: string, format: RunFormat, markColour: ThemeColour | undefined): RunFormat => (name === mark.name && markColour !== undefined ? { ...format, colour: markColour } : format);

/** The runs of inline content: bold (strong), italic (emphasis) and links keep their formatting and target. */
export function inlineRuns(node: Nodes, format: RunFormat, markColour: ThemeColour | undefined): TextRun[] {
  if (node.type === "text" || node.type === "inlineCode") return [{ ...format, text: softBreaks(node.value) }];
  // A hard break: an empty marker run; paragraphRuns puts the break on the next run.
  if (node.type === "break") return [{ ...format, text: "", lineBreakBefore: true }];
  const inner = innerFormat(node, format, markColour);
  // An inline component (a mark, #29) holds its words in its body.
  if (node.type === "folioComponent") return node.content.body.flatMap((child) => inlineRuns(child, inner, markColour));
  return "children" in node ? node.children.flatMap((child) => inlineRuns(child, inner, markColour)) : [];
}

const sameFormat = (a: TextRun, b: TextRun) => a.bold === b.bold && a.italic === b.italic && a.link === b.link && a.colour === b.colour;

/** The runs with the whitespace at the start of the first and the end of the last trimmed, and empty runs dropped. */
function trimmedEnds(runs: TextRun[]): TextRun[] {
  const first = runs[0];
  if (first === undefined) return runs;
  runs[0] = { ...first, text: first.text.trimStart() };
  const last = runs.at(-1)!;
  runs[runs.length - 1] = { ...last, text: last.text.trimEnd() };
  return runs.filter((run) => run.text !== "");
}

/**
 * The first run after a hard break: it carries the break, with the
 * whitespace around the break trimmed. Returns false for whitespace alone,
 * which waits for the next words.
 */
function pushAfterBreak(runs: TextRun[], last: TextRun, run: TextRun): boolean {
  const text = run.text.trimStart();
  if (text === "") return false;
  runs[runs.length - 1] = { ...last, text: last.text.trimEnd() };
  runs.push({ ...run, text, lineBreakBefore: true });
  return true;
}

/**
 * A paragraph as runs, its outer whitespace trimmed and neighbouring runs of
 * one format joined. A hard break starts a new run that carries the line
 * break, with the whitespace around the break trimmed, as in the HTML.
 */
export function paragraphRuns(node: Nodes, markColour?: ThemeColour): TextRun[] {
  const runs: TextRun[] = [];
  let pendingBreak = false;
  for (const run of inlineRuns(node, PLAIN, markColour)) {
    if (run.lineBreakBefore) {
      pendingBreak = runs.length > 0;
      continue;
    }
    const last = runs.at(-1);
    // A break is pending only after a run, so last is set when it is.
    if (last === undefined) runs.push(run);
    else if (pendingBreak) pendingBreak = !pushAfterBreak(runs, last, run);
    else if (sameFormat(last, run)) runs[runs.length - 1] = { ...last, text: last.text + run.text };
    else runs.push(run);
  }
  return trimmedEnds(runs);
}

/** The text of a component's checked fields: one line per item, its values joined by spaces. */
export function fieldLines(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(fieldLines);
  return holdsFields(value) ? objectFieldLines(Object.values(value)) : plainValueLines(value);
}

/** A field value that holds fields of its own: a list item, or a component's fields. */
const holdsFields = (value: unknown): value is object => typeof value === "object" && value !== null;

/** A plain field value as its one line; an unset value (undefined or null) has none. */
const plainValueLines = (value: unknown): string[] => (value == null ? [] : [String(value)]);

/** The field lines of an item's values: one line when every value is plain, else the lines of each. */
function objectFieldLines(values: unknown[]): string[] {
  if (values.every((v) => !holdsFields(v))) return [values.map(String).join(" ")];
  return values.flatMap(fieldLines);
}

export type StatItem = { value: string; label: string; caption?: string | undefined };

/**
 * A stat row's text in the order its HTML variant prints it (#30,
 * src/components/stat-row.ts): tiles print label, value, caption; plain and
 * ruled print the value first. fill and lead are not printed, so they are left out.
 */
export function statRowLines(items: readonly StatItem[], variant: string | undefined): string[] {
  return items.map((item) => {
    const words = variant === "tiles" ? [item.label, item.value, item.caption] : [item.value, item.label, item.caption];
    return words.filter((word) => word !== undefined).join(" ");
  });
}

/** A component block as plain paragraphs (see blockParagraphs). */
function componentParagraphs(node: Extract<Nodes, { type: "folioComponent" }>, variants: ComponentVariants): string[] {
  // A component with a Markdown body (a callout) is its body; one without (a stat row) is its field values.
  if (node.content.body.length > 0) return node.content.body.flatMap((child) => blockParagraphs(child, variants));
  if (node.name === statRow.name) return statRowLines((node.content.fields as { items: StatItem[] }).items, variants.get(node.name));
  // A diagram or chart has its own plain-text copy in its component file (the plainText hook, src/components/definition.ts).
  return COMPONENTS.get(node.name)?.plainText?.(node.content.fields) ?? fieldLines(node.content.fields);
}

/** A list as plain paragraphs. The HTML prints an ordered list's item numbers, so the plain text keeps them. */
function listParagraphs(node: Extract<Nodes, { type: "list" }>, variants: ComponentVariants): string[] {
  return node.children.flatMap((item, i) => {
    const paragraphs = blockParagraphs(item, variants);
    if (!node.ordered || paragraphs.length === 0) return paragraphs;
    return [`${(node.start ?? 1) + i}. ${paragraphs[0]!.trim()}`, ...paragraphs.slice(1)];
  });
}

/** A table as one paragraph per row, and any other block as the paragraphs of its children (see blockParagraphs). */
function otherParagraphs(node: Nodes, variants: ComponentVariants): string[] {
  if (node.type === "table") return node.children.map((row) => row.children.map(inlineText).join(" "));
  return "children" in node ? node.children.flatMap((child) => blockParagraphs(child, variants)) : [];
}

/** A block as plain paragraphs. variants is the style's variant per component, for the order a component prints its fields. */
export function blockParagraphs(node: Nodes, variants: ComponentVariants): string[] {
  switch (node.type) {
    case "paragraph":
    case "heading":
      return [inlineText(node)];
    case "code":
      return node.value.split("\n");
    case "folioComponent":
      return componentParagraphs(node, variants);
    case "list":
      return listParagraphs(node, variants);
    default:
      return otherParagraphs(node, variants);
  }
}

/** What a notice calls a block that is written as plain text. */
export function blockName(node: Nodes): string {
  if (node.type === "folioComponent") return node.name;
  if (node.type === "code") return "code block";
  if (node.type === "blockquote") return "quote";
  if (node.type === "thematicBreak") return "rule";
  return node.type;
}

/**
 * #43: the colour of a marked title part (src/components/mark.ts): the grey
 * part is muted (accent 3). The marker variant's tint highlight is not
 * written yet: its words keep the title colour.
 */
export const markColourOf = (variants: ComponentVariants): ThemeColour | undefined => (variants.get(mark.name) === "grey-part" ? ROLE_COLOUR.muted : undefined);

/** A region's paragraphs, as runs. Each block that is not a paragraph is written as plain text, with a notice. */
export function regionParagraphs(region: FilledRegion<SlideLayoutName>, variants: ComponentVariants, notice: Notice): SlideParagraph[] {
  return region.body.flatMap((block): SlideParagraph[] => {
    if (block.type === "paragraph") {
      const runs = paragraphRuns(block, markColourOf(variants));
      return runs.length === 0 ? [] : [{ runs }];
    }
    return plainLines(block, variants, notice, block.position?.start.line ?? region.line, `region "${region.name}"`);
  });
}


export const plainRuns = (text: string): TextRun[] => [{ ...PLAIN, text }];

/** A block as plain lines, with a notice that the PowerPoint file holds it as plain text. */
export function plainLines(block: Nodes, variants: ComponentVariants, notice: Notice, line: number, where: string): string[] {
  notice(line, `${where}: the PowerPoint file holds this ${blockName(block)} as plain text`);
  return blockParagraphs(block, variants).map((p) => p.trim()).filter((p) => p !== "");
}


export const isComponent = (node: Nodes, name: string) => node.type === "folioComponent" && node.name === name;
