import type { Element, Root, RootContent } from "hast";
import type { ComponentNode } from "./components/definition";

// The overflow build check (T3, src/fixed-pages.ts) names the first content
// that passes the page edge by what it is and where it starts in the source.
// These marks carry that into the HTML: every HTML element made from a
// Markdown node gets the source line where the node starts, and the element a
// component renders gets the component's name.

/** The data attribute names, as the browser reads them. */
export const SOURCE_LINE_ATTRIBUTE = "data-source-line";
export const COMPONENT_ATTRIBUTE = "data-component";
/** A deck marks each slide with its number and each region with its name (src/deck-render.ts). */
export const SLIDE_ATTRIBUTE = "data-slide";
export const REGION_ATTRIBUTE = "data-region";

/**
 * Marks the element a component renderer made with the component's name and
 * the component's place in the source. A renderer does not set either.
 */
export function markComponent(node: ComponentNode, element: Element): Element {
  return { ...element, position: node.position, properties: { ...element.properties, dataComponent: node.name } };
}

/** A rehype step: writes the source line of every positioned element as a data attribute. */
export function markSourceLines() {
  return (tree: Root) => {
    const visit = (node: Root | RootContent) => {
      if (node.type === "element") {
        const line = node.position?.start.line;
        if (line !== undefined) node.properties = { ...node.properties, dataSourceLine: line };
      }
      if ("children" in node) for (const child of node.children) visit(child);
    };
    visit(tree);
  };
}
