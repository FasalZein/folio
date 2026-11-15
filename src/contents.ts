import type { Heading, List, Nodes, Root } from "mdast";
import { contents } from "./components/contents";
import type { ComponentNode } from "./components/definition";

// Ticket #20: the contents list lists the top-level sections of the document
// body: the headings one level below the document title (# Title), so "##".
// Only headings directly in the body count, not headings inside a component.

/** The heading level a contents list lists. */
const SECTION_DEPTH = 2;

/**
 * The data attribute that marks a top-level section heading; its value is the
 * section title. The running header step reads it (src/running-header.ts).
 */
export const SECTION_ATTRIBUTE = "data-section";

/** The plain text of a heading, without its emphasis, links or marks. */
export function plainText(node: Nodes): string {
  // A mark (#29) is a component in the heading; its words are part of the title.
  if (node.type === "folioComponent") return node.content.body.map((child) => plainText(child)).join("");
  if ("value" in node && typeof node.value === "string") return node.value;
  return "children" in node ? node.children.map((child) => plainText(child)).join("") : "";
}

/**
 * Gives every top-level heading an id and a section mark (SECTION_ATTRIBUTE),
 * and fills each contents component with one entry per top-level heading: a
 * link to the heading's id with its text. The contents renderer reads these
 * entries; the print step fills their page numbers (src/contents-pages.ts).
 */
export function fillContents(tree: Root): void {
  const sections = tree.children.filter((node): node is Heading => node.type === "heading" && node.depth === SECTION_DEPTH);
  const entries = sections.map((heading, i) => {
    const id = `section-${i + 1}`;
    const text = plainText(heading);
    heading.data = { ...heading.data, hProperties: { ...heading.data?.hProperties, id, [SECTION_ATTRIBUTE]: text } };
    return { id, text };
  });
  const lists = tree.children.filter((node): node is ComponentNode => node.type === "folioComponent" && node.name === contents.name);
  for (const node of lists) {
    const list: List = {
      type: "list",
      ordered: false,
      spread: false,
      children: entries.map(({ id, text }) => ({
        type: "listItem",
        spread: false,
        children: [{ type: "paragraph", children: [{ type: "link", url: `#${id}`, children: [{ type: "text", value: text }] }] }],
      })),
    };
    node.content.body = [list];
  }
}
