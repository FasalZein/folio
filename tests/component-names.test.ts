// T1: the command is the test seam. These tests run `folio build` as a
// subprocess twice on the same source: once with this repository's src/, and
// once with a copy of src/ in which four components carry new names (their
// definitions, the shipped style's variants and the source's block tags
// renamed, nothing else). No allowed input reaches a rename through the
// command alone, so the copy is the seam; the outputs inspected are still
// stderr and the exit code only. Ticket #78: a check that names a component
// by its own copy of the name (and not from the component's definition)
// misses the renamed component, and the two runs then differ.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const fixtures = join(import.meta.dir, "fixtures");
const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load
const SUFFIX = "-renamed";

/** Each renamed component: its definition file and its name. */
const RENAMED = [
  { file: "card.ts", name: "card" },
  { file: "bar-chart.ts", name: "bar-chart" },
  { file: "label.ts", name: "label" },
  { file: "cover.ts", name: "cover" },
  // #79: the deck PowerPoint writer and the contents list take these names from their definitions too.
  { file: "stat-row.ts", name: "stat-row" },
  { file: "grid.ts", name: "grid" },
  { file: "timeline.ts", name: "timeline" },
  { file: "decision-tree.ts", name: "decision-tree" },
  { file: "contents.ts", name: "contents" },
] as const;

let workDir: string;
let renamedRoot: string;

/** Replaces the one occurrence of a text in a file; fails when the text is not there exactly once. */
function replaceOnce(path: string, from: string, to: string): void {
  const text = readFileSync(path, "utf8");
  const count = text.split(from).length - 1;
  if (count !== 1) throw new Error(`${path}: expected one "${from}", found ${count}`);
  writeFileSync(path, text.replace(from, to));
}

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-component-names-"));
  renamedRoot = join(workDir, "renamed");
  mkdirSync(renamedRoot);
  for (const part of ["src", "styles", "package.json", "tsconfig.json"]) cpSync(join(root, part), join(renamedRoot, part), { recursive: true });
  symlinkSync(join(root, "node_modules"), join(renamedRoot, "node_modules"));
  for (const { file, name } of RENAMED) replaceOnce(join(renamedRoot, "src", "components", file), `name: "${name}",`, `name: "${name}${SUFFIX}",`);
  const stylePath = join(renamedRoot, "styles", "gulf", "style.json");
  const style = JSON.parse(readFileSync(stylePath, "utf8")) as { variants: Record<string, string> };
  for (const { name } of RENAMED) {
    if (name in style.variants) {
      style.variants[`${name}${SUFFIX}`] = style.variants[name]!;
      delete style.variants[name];
    }
  }
  writeFileSync(stylePath, JSON.stringify(style, null, 2));
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

/** The source with each renamed component's tag renamed: fenced blocks, named blocks and inline components. A
 * named block without attributes is renamed only inside a region (four colons or more), because a slide region (:::timeline) may share a component's name. */
function renamedSource(markdown: string): string {
  let text = markdown;
  for (const { name } of RENAMED) {
    text = text.replaceAll(`\`\`\`${name}\n`, `\`\`\`${name}${SUFFIX}\n`).replaceAll(`:::${name}{`, `:::${name}${SUFFIX}{`).replaceAll(`::::${name}\n`, `::::${name}${SUFFIX}\n`).replaceAll(`:${name}[`, `:${name}${SUFFIX}[`);
  }
  return text;
}

/** Builds the source with one tree; returns stderr with the source's folder written as <dir> and the exit code. */
function build(tree: string, folder: string, markdown: string) {
  const dir = join(workDir, folder);
  mkdirSync(dir, { recursive: true });
  const source = join(dir, "source.md");
  writeFileSync(source, markdown);
  const run = Bun.spawnSync(["bun", join(tree, "src", "cli.ts"), "build", source], { stdout: "pipe", stderr: "pipe" });
  return { exitCode: run.exitCode, stderr: run.stderr.toString().replaceAll(dir, "<dir>") };
}

const CHART_SLIDE = `---
type: deck
style: gulf
title: Waiting Times
date: 2026-11-13
status: draft
confidentiality: Internal
---

::slide{layout="chart"}

:::chart
:label[Waiting times by clinic]

\`\`\`bar-chart
takeaway: "North Bay cut its wait the most"
categories: [North Bay, Harbour]
series:
  - name: Minutes saved
    values: [21, 9]
\`\`\`

Words that have no place on a chart slide.
:::
`;

const fixture = (path: string) => readFileSync(join(fixtures, path), "utf8");

describe("a renamed component", () => {
  test.each([
    // src/components/grid.ts: a card's span against its grid.
    { name: "card span", markdown: fixture("card-grid/span-too-wide.md"), expected: 'component "card", field "span": span 4 is wider than the grid' },
    // src/deck.ts and src/components/named-block.ts: the chart region takes one bar chart and a label above it; the paragraph is the one fault.
    { name: "chart region", markdown: CHART_SLIDE, expected: 'region "chart" takes one bar chart and an optional label above it, not a paragraph' },
    // src/components/cover.ts: a deck takes no cover.
    { name: "cover in a deck", markdown: fixture("cover/deck.md"), expected: 'component "cover": a cover is for flow documents such as a report; a deck takes no cover' },
    // src/cover.ts: a cover must be the first block.
    { name: "misplaced cover", markdown: fixture("cover/misplaced.md"), expected: 'component "cover": a cover must be the first block of the body' },
  ])(
    "$name: the build fails the same way under the new name",
    ({ name, markdown, expected }) => {
      const folder = name.replaceAll(" ", "-");
      const original = build(root, `${folder}-original`, markdown);
      expect(original.stderr).toContain(expected);
      expect(original.exitCode).toBe(1);
      const renamed = build(renamedRoot, `${folder}-renamed`, renamedSource(markdown));
      expect({ exitCode: renamed.exitCode, stderr: renamed.stderr.replaceAll(SUFFIX, "") }).toEqual(original);
    },
    BUILD_TIMEOUT_MS,
  );

  // #79: the PowerPoint writer of a deck writes a label, a stat row, a card grid,
  // a bar chart, a timeline and a decision tree natively; one it no longer
  // knows by name becomes plain text with a notice on stderr, or fails the
  // text parity check. The contents list is filled from the headings.
  test.each([
    { name: "sample deck", markdown: readFileSync(join(root, "samples", "deck.md"), "utf8") },
    { name: "card grid deck", markdown: fixture("deck/tile-grid-cards.md") },
    { name: "timeline deck", markdown: fixture("timeline/deck.md") },
    { name: "decision tree deck", markdown: fixture("decision-tree/deck.md") },
    { name: "contents list", markdown: fixture("contents/survey.md") },
  ])(
    "$name: the build writes the same way under the new names",
    ({ name, markdown }) => {
      const folder = name.replaceAll(" ", "-");
      const original = build(root, `${folder}-original`, markdown);
      expect(original.exitCode).toBe(0);
      const renamed = build(renamedRoot, `${folder}-renamed`, renamedSource(markdown));
      expect({ exitCode: renamed.exitCode, stderr: renamed.stderr.replaceAll(SUFFIX, "") }).toEqual(original);
    },
    BUILD_TIMEOUT_MS,
  );
});
