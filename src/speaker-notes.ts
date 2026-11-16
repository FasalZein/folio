import type { Nodes, RootContent } from "mdast";
import { TEXT_REFERENCE_NAME, type DataFile } from "./data-file";
import { dataReferenceText, type ReferenceProblem } from "./components/named-block";
import { label } from "./components/label";
import { mark } from "./components/mark";

// #66, D11: a slide's speaker notes go into the PowerPoint file as plain text,
// one line per paragraph, list item or code line. Markdown marks and the
// inline components (:mark[words], :label[words]) give their words, and a data
// reference (:data[key]) its value, as on a slide (D20); a missing key is a
// problem at its line, so the build fails.

type Read = { markdown: string; file: string; data: DataFile | undefined; references: ReferenceProblem[] };

/** The plain text of a notes block's children, or undefined when it holds no words. */
export function speakerNotesText(children: readonly RootContent[], markdown: string, file: string, data: DataFile | undefined, references: ReferenceProblem[]): string | undefined {
  const read: Read = { markdown, file, data, references };
  const text = children.flatMap((child) => blockLines(child, read)).join("\n").trim();
  return text === "" ? undefined : text;
}

/** The lines of a block: a code block keeps its lines; a paragraph or heading is one line; any other block is the lines of its children. */
function blockLines(node: Nodes, read: Read): string[] {
  if (node.type === "code") return node.value.split("\n");
  if (node.type === "paragraph" || node.type === "heading") return [inlineText(node, read)];
  return "children" in node ? node.children.flatMap((child) => blockLines(child, read)) : [];
}

/** The words of an inline node and its children. */
function inlineText(node: Nodes, read: Read): string {
  if (node.type === "break") return "\n";
  if (node.type === "textDirective") return directiveText(node, read);
  if (node.type === "image") return node.alt ?? "";
  if ("value" in node && typeof node.value === "string") return node.value;
  return "children" in node ? node.children.map((child) => inlineText(child, read)).join("") : "";
}

/** A data reference gives its value; a mark or a label its words; any other colon word stays as written, as in a region. */
function directiveText(node: Extract<Nodes, { type: "textDirective" }>, read: Read): string {
  const written = read.markdown.slice(node.position?.start.offset ?? 0, node.position?.end.offset ?? 0);
  if (node.name === TEXT_REFERENCE_NAME && written !== `:${TEXT_REFERENCE_NAME}`) {
    return dataReferenceText(written, { file: read.file, line: node.position?.start.line ?? 1 }, read.data, read.references);
  }
  if (node.name === mark.name || node.name === label.name) return node.children.map((child) => inlineText(child, read)).join("");
  return written;
}
