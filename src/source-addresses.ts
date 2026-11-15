import type { Definition, Nodes, Root } from "mdast";
import type { SourceLocation } from "./components/check";

// The addresses a source may point at. The HTML output is self-contained and
// the build must not fetch anything, so:
// - Images are not built yet (D58, second stage): every Markdown image fails,
//   with any address, in the inline and the reference form.
// - A link goes only to an http, https or mailto address, or to a # anchor in
//   the document. Any other scheme (javascript:, data:, file:) and any file
//   path fails. This covers inline links, reference links and their
//   definitions, and autolinks.
// The walk runs on the parsed source, before the build adds its own links
// (contents entries, note markers), so those are never checked here.

/** One located address problem: "file:line: reason". */
export type AddressProblem = SourceLocation & { reason: string };

/** An allowed link address: an http, https or mailto address, or a # anchor. */
const ALLOWED_LINK = /^(?:https?:|mailto:|#)/i;
const ALLOWED_LINK_TEXT = "a link goes to an http, https or mailto address, or to a # anchor in the document";
const IMAGES_NOT_BUILT =
  "images are not built yet. A later release adds them: the source names an image file by its path, a missing file fails the build, and every image needs a short description. Remove the image for now.";

/** The reason a link address is not allowed, or undefined when it is; where names a definition. */
function linkReason(url: string, where: string): string | undefined {
  return ALLOWED_LINK.test(url) ? undefined : `link address "${url}"${where}: ${ALLOWED_LINK_TEXT}`;
}

/** Every image, and every link address that is not allowed, in source order. */
export function findAddressProblems(tree: Root, file: string): AddressProblem[] {
  const definitions = new Map<string, Definition>();
  const imageOnly = new Set<string>();
  const linked = new Set<string>();
  const collect = (node: Nodes): void => {
    if (node.type === "definition") definitions.set(node.identifier, node);
    if (node.type === "imageReference") imageOnly.add(node.identifier);
    if (node.type === "linkReference") linked.add(node.identifier);
    if ("children" in node) node.children.forEach(collect);
  };
  collect(tree);

  const problems: AddressProblem[] = [];
  const at = (node: Nodes) => ({ file, line: node.position?.start.line ?? 1 });
  // A definition that only images use is reported on each image.
  const onlyImages = (node: Definition) => imageOnly.has(node.identifier) && !linked.has(node.identifier);
  const reasonOf = (node: Nodes): string | undefined => {
    switch (node.type) {
      case "image":
        return `image "${node.url}": ${IMAGES_NOT_BUILT}`;
      case "imageReference":
        return `image "${definitions.get(node.identifier)?.url ?? ""}" (reference [${node.label ?? node.identifier}]): ${IMAGES_NOT_BUILT}`;
      case "link":
        return linkReason(node.url, "");
      case "definition":
        return onlyImages(node) ? undefined : linkReason(node.url, ` (definition [${node.label ?? node.identifier}])`);
    }
    return undefined;
  };
  const visit = (node: Nodes): void => {
    const reason = reasonOf(node);
    if (reason !== undefined) problems.push({ ...at(node), reason });
    if ("children" in node) node.children.forEach(visit);
  };
  visit(tree);
  return problems.sort((a, b) => a.line - b.line);
}
