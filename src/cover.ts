import type { Heading, Nodes, Root, RootContent } from "mdast";
import { checkComponents, parseMarkdown, SourceCheckError, type ReferenceProblem } from "./components/named-block";
import type { ComponentNode } from "./components/definition";
import { plainText } from "./contents";
import type { DataFile } from "./data-file";
import type { FrontMatter } from "./front-matter";

// Ticket #31 (D18, D24, D78): the cover's text. The title comes from the
// front matter and may mark words (:mark[words], D77). The label at the top
// of the panel and the meta line at its foot come from the cover block, or
// else from the front matter: the confidentiality mark, and date · status ·
// version.

/** The separator between the parts of the default meta line. */
const META_SEPARATOR = " · ";
const COVER = "cover";

/** The front matter title as a checked heading, and as plain text for the page furniture. */
export type Title = { heading: Heading; text: string };

/**
 * Reads the front matter title as a level 1 heading, so that a mark in it
 * (D77) is checked like a mark in any heading. A problem names the line of
 * the title key. The plain text has each mark's words in place.
 */
export function readTitle(title: string, file: string, line: number, data: DataFile | undefined): Title {
  const markdown = `# ${title}`;
  const tree = parseMarkdown(markdown);
  const { problems, references } = checkComponents(tree, markdown, file, data);
  if (problems.length > 0 || references.length > 0) {
    throw new SourceCheckError(
      problems.map((p) => ({ ...p, line })),
      references.map((p) => ({ ...p, line })),
      [],
    );
  }
  const [heading] = tree.children;
  // A "# " line always parses as one heading.
  if (heading?.type !== "heading") throw new Error("the title did not parse as a heading");
  // The title text sits on the line of the title key: the overflow check names that line.
  atLine(heading, line);
  return { heading, text: plainText(heading) };
}

/** Moves a node and everything in it to one source line. */
function atLine(node: Nodes, line: number): void {
  node.position = { start: { line, column: 1 }, end: { line, column: 1 } };
  if (node.type === "folioComponent") for (const child of node.content.body) atLine(child, line);
  if ("children" in node) for (const child of node.children) atLine(child, line);
}

const isCover = (node: RootContent): node is ComponentNode => node.type === "folioComponent" && node.name === COVER;

/** D24: a cover opens the document, so a cover block is the first block of the body. One problem per misplaced cover block. */
export function checkCoverPlace(tree: Root, file: string): ReferenceProblem[] {
  return tree.children.flatMap((node, i) =>
    isCover(node) && i > 0 ? [{ file, line: node.position?.start.line ?? 1, reason: 'component "cover": a cover must be the first block of the body' }] : [],
  );
}

/** Fills the body of the cover component from the front matter and the block's label and meta fields. The cover renderer reads this body (src/components/cover.ts). */
export function fillCover(tree: Root, frontMatter: FrontMatter, title: Title): void {
  const meta = [frontMatter.date, frontMatter.status, frontMatter.version].filter((part): part is string => part !== undefined).join(META_SEPARATOR);
  for (const node of tree.children.filter(isCover)) {
    const fields = node.content.fields as { label?: string; meta?: string };
    node.content.body = [
      { type: "paragraph", children: [{ type: "text", value: fields.label ?? frontMatter.confidentiality }] },
      title.heading,
      { type: "paragraph", children: [{ type: "text", value: fields.meta ?? meta }] },
    ];
  }
}
