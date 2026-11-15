import type { FootnoteDefinition, FootnoteReference, Nodes, Root, RootContent, Text } from "mdast";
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
    const line = lineOf(node);
    if (node.type === "footnoteReference") return addMarker(found, node, line);
    if (node.type === "text") return addMarkerText(found, node, markdown, line);
    if (node.type === "footnoteDefinition") found.notes.push({ identifier: node.identifier, place: { label: labelOf(node), line }, node });
    if ("children" in node) for (const child of node.children) visit(child);
  };
  visit(tree);
  return found;
}

/** A marker that the parser read as one: a note with its label exists. */
function addMarker(found: Found, node: FootnoteReference, line: number): void {
  const places = found.markers.get(node.identifier) ?? [];
  places.push({ label: labelOf(node), line });
  found.markers.set(node.identifier, places);
}

/** Each marker that the parser left as text, on its own line. */
function addMarkerText(found: Found, node: Text, markdown: string, line: number): void {
  const written = writtenText(node, markdown);
  for (const m of written.matchAll(MARKER_TEXT)) {
    found.unmatched.push({ label: m[1] ?? "", line: line + newlines(written.slice(0, m.index)) });
  }
}

/** Read the source as written: an escaped "\\[^1]" is not a marker. A node with no source span has no text. */
function writtenText(node: Text, markdown: string): string {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  return start === undefined || end === undefined ? "" : markdown.slice(start, end);
}

const newlines = (text: string) => text.split("\n").length - 1;
const lineOf = (node: Nodes) => node.position?.start.line ?? 1;
const labelOf = (node: FootnoteReference | FootnoteDefinition) => node.label ?? node.identifier;

function removeNotes(node: Nodes): void {
  if (!("children" in node)) return;
  const children = node.children as RootContent[];
  const kept = children.filter((child) => child.type !== "footnoteDefinition");
  children.splice(0, children.length, ...kept);
  for (const child of kept) removeNotes(child);
}
