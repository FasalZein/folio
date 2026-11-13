import type { Nodes, Root } from "mdast";

// D15: a source is Markdown only. The Markdown parser keeps raw HTML (block
// HTML, inline tags, style blocks and comments) as "html" nodes; HTML text in
// code is a code node and an autolink is a link, so neither is found here.

/** One source line that holds raw HTML, with the first piece of HTML on it. */
export type RawHtmlPlace = { file: string; line: number; html: string };

const QUOTE_MAX_CHARS = 60;

/** Every source line with raw HTML, in source order, one place per line. */
export function findRawHtml(tree: Root, file: string): RawHtmlPlace[] {
  const places = new Map<number, RawHtmlPlace>();
  const visit = (node: Nodes): void => {
    if (node.type === "html") {
      const line = node.position?.start.line ?? 1;
      if (!places.has(line)) places.set(line, { file, line, html: node.value });
    }
    if ("children" in node) node.children.forEach(visit);
  };
  visit(tree);
  return [...places.values()].sort((a, b) => a.line - b.line);
}

/** "file:line: raw HTML `<div>`: reason", with the way to a missing piece. */
export function formatRawHtml(place: RawHtmlPlace): string {
  const html = place.html.trim();
  const kind = html.startsWith("<!--") ? "raw HTML (an HTML comment)" : "raw HTML";
  return `${place.file}:${place.line}: ${kind} \`${quote(html)}\`: a source is Markdown only. Use a component (run "folio describe" to list them), or request a new component or variant for the missing piece.`;
}

/** The first line of the HTML, cut short. */
function quote(html: string): string {
  const first = html.split("\n")[0] ?? "";
  return first.length > QUOTE_MAX_CHARS ? `${first.slice(0, QUOTE_MAX_CHARS)}...` : first;
}
