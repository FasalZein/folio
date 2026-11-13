import type { Root } from "mdast";
import type { ComponentNode } from "./components/definition";
import type { FrontMatter } from "./front-matter";

// Ticket #31 (D18, D24): the cover shows front matter values only. The label
// at the top of the panel holds the confidentiality mark; the meta line at
// its foot holds the date, the status and the version, when given.

/** The separator between the parts of the cover's meta line. */
const META_SEPARATOR = " · ";

/** Fills the body of every cover component from the front matter. The cover renderer reads this body (src/components/cover.ts). */
export function fillCover(tree: Root, frontMatter: FrontMatter): void {
  const covers = tree.children.filter((node): node is ComponentNode => node.type === "folioComponent" && node.name === "cover");
  const meta = [frontMatter.date, frontMatter.status, frontMatter.version].filter((part): part is string => part !== undefined).join(META_SEPARATOR);
  for (const node of covers) {
    node.content.body = [
      { type: "paragraph", children: [{ type: "text", value: frontMatter.confidentiality }] },
      { type: "heading", depth: 1, children: [{ type: "text", value: frontMatter.title }] },
      { type: "paragraph", children: [{ type: "text", value: meta }] },
    ];
  }
}
