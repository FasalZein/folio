// T1: the command is the test seam. These tests run `folio build` and
// `folio describe` as subprocesses on nested arcs fixtures (#33, D66, D83,
// D84, D85) and inspect the PDF text, the page images, stderr, the exit code
// and the output folder.
//
// Two exceptions (AGENTS.md T1 rule), each because no other output shows the
// behaviour exactly:
// - The arc tests read the drawn circles (radius, stroke width, dash length)
//   from the built HTML file: the PDF holds no arc lengths, and a pixel count
//   of the page image cannot tell a 1.5-stroke minimum from a nearby value.
//   The HTML file is a build output (D27), so the command stays the seam.
// - The CSS dedupe test calls componentCss: a block written twice draws the
//   same page, so no build output shows it.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractText, getDocumentProxy } from "unpdf";
import { componentCss } from "../src/render";
import { DIAGRAM_CSS } from "../src/diagram";
import { loadStyle } from "../src/style";
import { decodePng, expectReferenceImages } from "./reference-image";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures", "nested-arcs");
const gulfStyle = join(import.meta.dir, "..", "styles", "gulf", "style.json");
const styleFixtures = join(import.meta.dir, "fixtures", "styles");

const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load

let workDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-nested-arcs-"));
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

function fixtureSource(name: string, extra: string[] = []): string {
  const source = join(workDir, `${name}.md`);
  copyFileSync(join(fixtures, `${name}.md`), source);
  for (const file of extra) copyFileSync(join(fixtures, file), join(workDir, file));
  return source;
}

function folio(...args: string[]) {
  const run = Bun.spawnSync(["bun", cli, ...args], { stdout: "pipe", stderr: "pipe" });
  return { exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
}

/** The 1-based line of the fixture that holds the marker text; from is a line to search after. */
function lineOf(name: string, marker: string, from = 0): number {
  const lines = readFileSync(join(fixtures, `${name}.md`), "utf8").split("\n");
  const index = lines.findIndex((line, i) => i >= from && line.includes(marker));
  if (index < 0) throw new Error(`marker not in fixture ${name}: ${marker}`);
  return index + 1;
}

async function pdfText(path: string): Promise<string> {
  const pdf = await getDocumentProxy(new Uint8Array(readFileSync(path)));
  return (await extractText(pdf, { mergePages: true })).text.replace(/\s+/g, " ");
}

const PX_PER_MM = 150 / 25.4;
const PAPER_TOLERANCE = 2;
const MM_PER_A4_WIDTH = 210;
const rgbOf = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const near = (a: number[], b: number[], by: number) => a.every((v, i) => Math.abs(v - b[i]!) <= by);

describe("nested arcs", () => {
  test(
    "three arcs build in Gulf on an A4 page, with every label, every value with its unit, and the takeaway in the PDF text",
    async () => {
      const source = fixtureSource("page");
      const run = folio("build", source);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const text = await pdfText(join(workDir, "page", "page.pdf"));
      // D83, D84: the unit prints right after each value; a unit that starts with a symbol prints with no space.
      for (const words of ["Vaccination 86%", "Screening 64%", "Follow-up calls 41%", "Follow-up calls are furthest behind, with six weeks left."]) expect(text).toContain(words);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a value by data key builds and prints the data file's value (D20)",
    async () => {
      const source = fixtureSource("data-key", ["targets.yaml"]);
      const run = folio("build", source);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const text = await pdfText(join(workDir, "data-key", "data-key.pdf"));
      for (const words of ["Vaccination 86", "Screening 64", "Screening is on track."]) expect(text).toContain(words);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "the drawn nested arcs are as wide as their region, the column between the page margins, to the nearest pixel of the page image",
    () => {
      const source = fixtureSource("page");
      expect(folio("build", source).exitCode).toBe(0);
      const image = decodePng(join(workDir, "page", "page-page-1.png"));
      const roles = (JSON.parse(readFileSync(gulfStyle, "utf8")) as { roles: Record<string, string> }).roles;
      const mm = (role: string) => Number(/^([\d.]+)mm$/.exec(roles[role]!)![1]);
      const left = mm("page-margin-left") * PX_PER_MM;
      const right = (MM_PER_A4_WIDTH - mm("page-margin-right")) * PX_PER_MM;
      // The band: the pixel rows that hold an arc (tile or panel colour); in them every pixel that is not paper is the card or its contents.
      const paper = rgbOf(roles.paper!);
      const arcs = [rgbOf(roles.tile!), rgbOf(roles.panel!)];
      const pixel = (x: number, y: number) => [0, 1, 2].map((c) => image.rgba[(y * image.width + x) * 4 + c]!);
      let minX = image.width;
      let maxX = -1;
      let bandRows = 0;
      for (let y = 0; y < image.height; y++) {
        let row = false;
        for (let x = 0; x < image.width && !row; x++) row = arcs.some((p) => near(pixel(x, y), p, 6));
        if (!row) continue;
        bandRows++;
        for (let x = 0; x < image.width; x++) {
          if (near(pixel(x, y), paper, PAPER_TOLERANCE)) continue;
          minX = Math.min(minX, x);
          maxX = Math.max(maxX, x);
        }
      }
      expect(bandRows).toBeGreaterThan(0);
      expect(Math.abs(minX - left)).toBeLessThanOrEqual(1);
      expect(Math.abs(maxX + 1 - right)).toBeLessThanOrEqual(1);
    },
    BUILD_TIMEOUT_MS,
  );

  const fieldErrors = [
    // D74, D17: at most four arcs; the fifth is named.
    { name: "too-many", marker: "- label: E", field: "arcs[4]", reason: "the nested arcs hold at most 4 arcs, and this one has 5" },
    { name: "inner-greater", marker: "value: 86", field: "arcs[1].value", reason: '86 is greater than 64, the value of the arc around it (arcs[0], "Vaccination"); write the arcs from the largest value to the smallest' },
    // D83: a value is a percent of a full ring.
    { name: "over-100", marker: "value: 120", field: "arcs[0].value", reason: "120 is not a percent from 0 to 100; an arc's value is its share of a full ring" },
    // D98: an unquoted YAML number that would print differently from the source fails and says to quote it.
    { name: "unquoted-decimal", marker: "value: 86.50", field: "arcs[0].value", reason: 'the unquoted number 86.50 would print as 86.5; write it in quotes ("86.50") to print it as written' },
    { name: "below-0", marker: "value: -5", field: "arcs[0].value", reason: "-5 is not a percent from 0 to 100; an arc's value is its share of a full ring" },
    // D83: exactly one arc carries takeaway: true.
    { name: "no-takeaway", marker: "arcs:", field: "arcs", reason: "one arc needs takeaway: true: the arc that the takeaway sentence is about" },
    { name: "two-takeaways", marker: "takeaway: true", field: "arcs[1].takeaway", reason: 'only one arc can be the takeaway\'s, and arcs[0] ("Vaccination") is already', after: "- label: Screening" },
    // D77: a mark draws the grey part of the takeaway only.
    { name: "mark-elsewhere", marker: "- label: Vaccination :mark", field: "arcs[0].label", reason: "a :mark is allowed only in the takeaway, where it draws its second part in the muted colour; write these words without it" },
    { name: "missing-key", marker: "value: !data", field: "arcs[0].value", reason: 'data key "targets.nope": the source names no data file (add "data: <path>" to the front matter)' },
  ] as const;

  for (const error of fieldErrors) {
    test(`${error.name}: the build fails with file, line, component, field and reason, and writes nothing`, () => {
      const source = fixtureSource(error.name);
      const run = folio("build", source);
      expect(run.exitCode).not.toBe(0);
      const from = "after" in error ? lineOf(error.name, error.after) : 0;
      expect(run.stderr).toBe(`folio: ${source}:${lineOf(error.name, error.marker, from)}: component "nested-arcs", field "${error.field}": ${error.reason}\n`);
      expect(existsSync(join(workDir, error.name))).toBe(false);
    });
  }

  test(
    "rings too small for text at the smallest type role fail the diagram text check with file, line and component (D66)",
    () => {
      const source = fixtureSource("too-small");
      const run = folio("build", source);
      expect(run.exitCode).not.toBe(0);
      const escaped = source.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      expect(run.stderr).toMatch(new RegExp(`build check "diagram text" failed: ${escaped}:${lineOf("too-small", "\`\`\`nested-arcs")}: component "nested-arcs": text "Vaccination" is [\\d.]+ px, smaller than the smallest type role "label"`));
      expect(existsSync(join(workDir, "too-small"))).toBe(false);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a label too long for the page fails the diagram fit check with file, line and component",
    () => {
      const source = fixtureSource("long-label");
      const run = folio("build", source);
      expect(run.exitCode).not.toBe(0);
      const escaped = source.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      expect(run.stderr).toMatch(new RegExp(`build check "diagram fit" failed: ${escaped}:${lineOf("long-label", "\`\`\`nested-arcs")}: component "nested-arcs": text "[^"]*" runs [\\d.]+ px past the diagram's edge`));
      expect(existsSync(join(workDir, "long-label"))).toBe(false);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "#86: names that run under the rings fail the diagram fit check with file, line and reason, and the same card builds in Gulf",
    () => {
      // The GII trial's spacing steps in px (space-8 64 px, so rings of 160 px) in a half-width card leave the names a column narrower than their text.
      const source = fixtureSource("narrow-card");
      const run = folio("build", source, "--style", join(styleFixtures, "gulf-px-spacing", "style.json"));
      expect(run.exitCode).not.toBe(0);
      const escaped = source.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      expect(run.stderr).toMatch(new RegExp(`build check "diagram fit" failed: ${escaped}:${lineOf("narrow-card", "\`\`\`nested-arcs")}: component "nested-arcs": text "[^"]*" runs [\\d.]+ px under the rings`));
      expect(existsSync(join(workDir, "narrow-card"))).toBe(false);
      // Gulf's steps are in rem (space-8 4rem, about 51 px at its 9.5pt body), so its rings leave the names room.
      const gulf = folio("build", source);
      expect(gulf.stderr).toBe("");
      expect(gulf.exitCode).toBe(0);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "#86: a name in the empty corner of the rings' square, clear of the outer ring, builds",
    () => {
      // One arc has only the top name row; in the narrow card it reaches into the rings' square, left of the circle, and stays clear of the ring's ink.
      const source = fixtureSource("narrow-card-one-arc");
      const run = folio("build", source, "--style", join(styleFixtures, "gulf-px-spacing", "style.json"));
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a deck slide with nested arcs builds: the PowerPoint file holds them as plain text, and the text parity check passes",
    async () => {
      const source = fixtureSource("deck");
      const run = folio("build", source);
      expect(run.stderr).toBe(`folio: ${source}:${lineOf("deck", "\`\`\`nested-arcs")}: slide 1: region "statement": the PowerPoint file holds this nested-arcs as plain text\n`);
      expect(run.exitCode).toBe(0);
      expect(existsSync(join(workDir, "deck", "deck.pptx"))).toBe(true);
      const text = await pdfText(join(workDir, "deck", "deck.pdf"));
      for (const words of ["Vaccination 86%", "Follow-up calls 41%", "six weeks left."]) expect(text).toContain(words);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "the worst case (four arcs, long labels, a long unit, 100 and 0.5) builds with every label, value and the takeaway in the PDF text",
    async () => {
      const source = fixtureSource("worst-case");
      const run = folio("build", source);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const text = await pdfText(join(workDir, "worst-case", "worst-case.pdf"));
      for (const words of ["Childhood vaccination at every clinic 100% of the yearly target", "Évaluation du dépistage à Ørestad 99.5%", "Follow-up calls after discharge 3.25%", "Home visits to patients over 80 0.5%", "before the board meets in December."]) expect(text).toContain(words);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "four arcs build: a marked takeaway prints whole, and each ring is drawn as an arc, the innermost with a small value too (D84)",
    async () => {
      const source = fixtureSource("four-arcs");
      const run = folio("build", source);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const text = await pdfText(join(workDir, "four-arcs", "four-arcs.pdf"));
      for (const words of ["Home visits 2%", "Home visits are furthest behind, at 2% of the target"]) expect(text).toContain(words);
      // D84: the four rings fit the circle of three; the innermost ring keeps a hole, and its arc is longer than it is wide.
      const html = readFileSync(join(workDir, "four-arcs", "four-arcs.html"), "utf8");
      const radii = [...html.matchAll(/<circle[^>]* r="([\d.]+)"[^>]*stroke-dasharray/g)].map((m) => Number(m[1]));
      expect(radii).toHaveLength(4);
      const stroke = Number(/stroke-width="([\d.]+)"/.exec(html)![1]);
      expect(Math.min(...radii) - stroke / 2).toBeGreaterThanOrEqual(17 - 0.01);
      expect(Math.max(...radii) + stroke / 2).toBeLessThanOrEqual(83 + 0.01);
      expect(html).toContain('<span class="mark">at 2% of the target</span>');
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a unit that starts with a digit prints after a space, so the value and the unit stay two numbers (D84)",
    async () => {
      const source = fixtureSource("digit-unit");
      const run = folio("build", source);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const text = await pdfText(join(workDir, "digit-unit", "digit-unit.pdf"));
      expect(text).toContain("Vaccination 50 2x");
      expect(text).not.toContain("502x");
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "small values keep their order in the drawing: no arc sweeps further than the arc around it, and each is at least 1.5 strokes long or as long as the arc around it (D85)",
    () => {
      const source = fixtureSource("small-values");
      const run = folio("build", source);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const html = readFileSync(join(workDir, "small-values", "small-values.html"), "utf8");
      const stroke = Number(/stroke-width="([\d.]+)"/.exec(html)![1]);
      const arcs = [...html.matchAll(/<circle[^>]* r="([\d.]+)"[^>]*stroke-dasharray: ([\d.]+) /g)].map((m) => ({ r: Number(m[1]), sweep: Number(m[2]) }));
      expect(arcs).toHaveLength(4);
      // An arc's length in strokes: its share of the ring times the ring's length, over the stroke.
      const strokes = (arc: { r: number; sweep: number }) => (arc.sweep / 100) * 2 * Math.PI * arc.r / stroke;
      for (let i = 1; i < arcs.length; i++) expect(arcs[i]!.sweep).toBeLessThanOrEqual(arcs[i - 1]!.sweep + 1e-9);
      // Values 10, 8, 5, 1 (the review's case): 10 and 8 are longer than 1.5 strokes and draw exact;
      // 5 is shorter, so it draws 1.5 strokes long (under the 8 around it); 1 would draw 1.5 strokes of its
      // smaller ring, a longer sweep than the arc around it, so it is capped at that arc's sweep.
      expect(arcs[0]!.sweep).toBeCloseTo(10, 6);
      expect(arcs[1]!.sweep).toBeCloseTo(8, 6);
      expect(strokes(arcs[2]!)).toBeCloseTo(1.5, 6);
      expect(arcs[3]!.sweep).toBeCloseTo(arcs[2]!.sweep, 6);
    },
    BUILD_TIMEOUT_MS,
  );

  // T5: the look of styles/gulf/DESIGN.md "Nested arcs" and the approved stats page (D74), on a page, in a slide region and in the worst case.
  test("the nested arcs on an A4 page in Gulf equal their stored reference image", () => expectReferenceImages("nested-arcs/page", "nested-arcs-page-gulf"), BUILD_TIMEOUT_MS);
  test("the deck nested arcs in Gulf equal their stored reference image", () => expectReferenceImages("nested-arcs/deck", "nested-arcs-deck-gulf"), BUILD_TIMEOUT_MS);
  test("four nested arcs with a marked takeaway in Gulf equal their stored reference image", () => expectReferenceImages("nested-arcs/four-arcs", "nested-arcs-four-arcs-gulf"), BUILD_TIMEOUT_MS);
  test("the worst-case nested arcs in Gulf equal their stored reference image", () => expectReferenceImages("nested-arcs/worst-case", "nested-arcs-worst-case-gulf"), BUILD_TIMEOUT_MS);

  test("the page CSS holds the shared diagram card once, though the timeline and the nested arcs both list it", () => {
    const css = componentCss(loadStyle(gulfStyle));
    expect(css.split(DIAGRAM_CSS).length - 1).toBe(1);
    expect(css).toContain(".nested-arcs-rings");
    expect(css).toContain(".diagram-pill");
  });

  test("folio describe documents the nested arcs: the arc fields, the unit, the takeaway flag and the limits", () => {
    const run = folio("describe", "nested-arcs");
    expect(run.stderr).toBe("");
    expect(run.exitCode).toBe(0);
    for (const line of [
      "form: fenced block",
      "  takeaway: text, required",
      "  unit: text, optional",
      "  arcs: list, required, each item has:",
      "    label: text, required",
      "    value: number, required, printed as written",
      "    takeaway: flag, optional, true or false",
      "  plain: at most 4 arcs, outermost first; each value is a percent of a full ring (0 to 100)",
      "```nested-arcs",
    ]) {
      expect(run.stdout).toContain(line);
    }
  });
});
