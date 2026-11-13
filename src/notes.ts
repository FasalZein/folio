import type { FootnoteDefinition, Nodes, Root, RootContent } from "mdast";
import type { ReferenceProblem } from "./components/named-block";

// D63: notes are endnotes. A source writes a note in the Markdown footnote
// form: a marker in the text ([^label]) and the note elsewhere
// ([^label]: text). The GFM footnote extension parses both (src/components/
// named-block.ts); remark-rehype numbers the markers in citation order and
// prints the notes in one list at the end of the document (src/render.ts).
//
// The parser reads a marker as a marker only when a note with its label
// exists; otherwise the marker stays text. This check finds such text, and
// notes that no marker cites, so that each fails the build with its line (D17).

/** A marker that the parser left as text: "[^label]", not after a backslash. */
const MARKER_TEXT = /(?<!\\)\[\^([^\]\s]+)\]/g;

/** One note marker or note in the source: its label as written and its line. */
type Place = { label: string; line: number };

/** What the walk finds: cited markers, notes, and marker text with no note. */
type Found = { markers: Map<string, Place[]>; notes: { identifier: string; place: Place; node: FootnoteDefinition }[]; unmatched: Place[] };

/**
 * Checks the notes of a flow document and returns the problems: a marker with
 * no note, a note that no marker cites, a label with two notes. Moves every
 * note to the end of the root, so that the renderer finds a note written
 * inside a named block too.
 */
export function checkNotes(tree: Root, markdown: string, file: string): ReferenceProblem[] {
  const found = findNotes(tree, markdown);
  const problems: ReferenceProblem[] = found.unmatched.map(({ label, line }) => ({ file, line, reason: `note marker [^${label}] has no note: write the note on its own line as [^${label}]: and the note text` }));
  const seen = new Set<string>();
  for (const { identifier, place } of found.notes) {
    if (seen.has(identifier)) problems.push({ file, line: place.line, reason: `a second note [^${place.label}]: write each note once` });
    else if (!found.markers.has(identifier)) problems.push({ file, line: place.line, reason: `note [^${place.label}] is not cited: cite it with [^${place.label}] in the text, or remove it` });
    seen.add(identifier);
  }
  removeNotes(tree);
  tree.children.push(...found.notes.map((n) => n.node));
  return problems;
}

/**
 * Fails every note and note marker in a document with fixed pages (a deck or
 * a one-pager): notes print at the end of a flow document (D63).
 */
export function rejectNotes(tree: Nodes, markdown: string, file: string, typeName: string): ReferenceProblem[] {
  const found = findNotes(tree, markdown);
  const places = [...[...found.markers.values()].flat(), ...found.unmatched, ...found.notes.map((n) => n.place)];
  return places.map(({ label, line }) => ({ file, line, reason: `note [^${label}]: notes are for flow documents such as a report; a ${typeName} takes no notes` }));
}

function findNotes(tree: Nodes, markdown: string): Found {
  const found: Found = { markers: new Map(), notes: [], unmatched: [] };
  const visit = (node: Nodes) => {
    const line = node.position?.start.line ?? 1;
    switch (node.type) {
      case "footnoteReference": {
        const places = found.markers.get(node.identifier) ?? [];
        places.push({ label: node.label ?? node.identifier, line });
        found.markers.set(node.identifier, places);
        return;
      }
      case "footnoteDefinition":
        found.notes.push({ identifier: node.identifier, place: { label: node.label ?? node.identifier, line }, node });
        break;
      case "text": {
        // Read the source as written: an escaped "\\[^1]" is not a marker.
        const start = node.position?.start.offset;
        const end = node.position?.end.offset;
        if (start === undefined || end === undefined) return;
        const written = markdown.slice(start, end);
        for (const m of written.matchAll(MARKER_TEXT)) {
          const before = written.slice(0, m.index);
          found.unmatched.push({ label: m[1] ?? "", line: line + (before.match(/\n/g)?.length ?? 0) });
        }
        return;
      }
    }
    if ("children" in node) for (const child of node.children) visit(child);
  };
  visit(tree);
  return found;
}

function removeNotes(node: Nodes): void {
  if (!("children" in node)) return;
  const children = node.children as RootContent[];
  const kept = children.filter((child) => child.type !== "footnoteDefinition");
  children.splice(0, children.length, ...kept);
  for (const child of kept) removeNotes(child);
}
