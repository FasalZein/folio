// T1, T4: package validity. These tests run `folio build` on the deck fixtures that build, then run
// the Open XML SDK validator on each PowerPoint file (tests/pptx-validation.ts). nix must be
// installed: it supplies .NET for the validator.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { validatePptx } from "./pptx-validation";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures");
const harbourStyle = join(fixtures, "styles", "harbour");
const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load
// The first run downloads the .NET SDK through nix and the Open XML SDK package through NuGet.
const VALIDATE_TIMEOUT_MS = 600_000;

/** Every deck fixture that builds, with the style arguments it is built with. */
const DECKS: { name: string; source: string; args: string[]; data?: string }[] = [
  { name: "three-slides-gulf", source: "deck/three-slides.md", args: [] },
  { name: "three-slides-harbour", source: "deck/three-slides.md", args: ["--style", harbourStyle] },
  { name: "scaled-type", source: "deck/scaled-type.md", args: [] },
  { name: "labels-deck", source: "labels/deck.md", args: [] },
  // #45: native bar charts, one with per-point label formats.
  { name: "three-layouts", source: "slide-layouts/three-layouts.md", args: [] },
  { name: "chart-slide-formats", source: "bar-chart/chart-slide-formats.md", args: [] },
  // #80: a unit holding "$&", a replacement pattern, in the per-point label formats.
  { name: "chart-slide-replacement-unit", source: "bar-chart/chart-slide-replacement-unit.md", args: [] },
  // D101: a native bar chart with negative values and an axis minimum.
  { name: "chart-slide-negative", source: "bar-chart/chart-slide-negative.md", args: [] },
  // #43: native cards and tiles on the tile grid slide.
  { name: "tile-grid-cards", source: "deck/tile-grid-cards.md", args: [] },
  { name: "sample-deck", source: "../../samples/deck.md", args: [] },
  // #44: the native decision tree (the sample deck above holds the native timeline).
  { name: "decision-tree-deck", source: "decision-tree/deck.md", args: [] },
  { name: "timeline-outside-names", source: "deck/timeline-outside-names.md", args: [] },
  // #74: two decision trees on one slide.
  { name: "two-diagrams", source: "deck/two-diagrams.md", args: [] },
  // #66: speaker notes with paragraphs, marks and a data reference.
  { name: "notes-data", source: "deck/notes-data.md", args: [], data: "deck/notes-data.yaml" },
];

let workDir: string;
const built: Record<string, string> = {};

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-pptx-validation-"));
  for (const deck of DECKS) {
    const dir = join(workDir, deck.name);
    mkdirSync(dir);
    copyFileSync(join(fixtures, deck.source), join(dir, "source.md"));
    if (deck.data !== undefined) copyFileSync(join(fixtures, deck.data), join(dir, basename(deck.data)));
    const run = Bun.spawnSync(["bun", cli, "build", join(dir, "source.md"), ...deck.args], { stdout: "pipe", stderr: "pipe" });
    if (run.exitCode !== 0) throw new Error(`${deck.name} did not build:\n${run.stderr.toString()}`);
    built[deck.name] = join(dir, "source", "source.pptx");
  }
}, BUILD_TIMEOUT_MS * DECKS.length);

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

/** Writes a copy of a PowerPoint file with one part replaced. */
function withPart(pptx: string, part: string, edit: (xml: string) => string, out: string): string {
  const parts = unzipSync(new Uint8Array(readFileSync(pptx)));
  const original = parts[part];
  if (!original) throw new Error(`no part ${part} in ${pptx}`);
  parts[part] = strToU8(edit(strFromU8(original)));
  writeFileSync(out, zipSync(parts));
  return out;
}

describe("PowerPoint package validity (T4)", () => {
  test("the PowerPoint file of every deck fixture has zero validation errors", () => {
    const paths = DECKS.map((deck) => built[deck.name]!);
    const result = validatePptx(paths);
    expect(result.output).not.toContain(": cannot validate:");
    for (const path of paths) expect(result.output).toContain(`${path}: 0 error(s)`);
    expect(result.ok).toBe(true);
  }, VALIDATE_TIMEOUT_MS);

  test("a package with one schema-invalid part fails, and the message names the part", () => {
    const broken = withPart(built["three-slides-gulf"]!, "ppt/slides/slide2.xml", (xml) => xml.replace("</p:spTree>", "<p:unknownShape/></p:spTree>"), join(workDir, "invalid-child.pptx"));
    const result = validatePptx([broken]);
    expect(result.ok).toBe(false);
    expect(result.output).toContain(`${broken}: /ppt/slides/slide2.xml `);
    expect(result.output).toContain("unknownShape");
    expect(result.output).toContain(`${broken}: 1 error(s)`);
  }, VALIDATE_TIMEOUT_MS);

  test("a package with one part that is not well-formed XML fails, and the message names the part", () => {
    const broken = withPart(built["three-slides-gulf"]!, "ppt/slides/slide3.xml", (xml) => xml.replace("</p:sld>", ""), join(workDir, "unclosed.pptx"));
    const result = validatePptx([broken]);
    expect(result.ok).toBe(false);
    expect(result.output).toContain(`${broken}: /ppt/slides/slide3.xml `);
  }, VALIDATE_TIMEOUT_MS);
});
