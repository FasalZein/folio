// T1: the command is the test seam. These tests run `folio build` and
// `folio describe` as subprocesses on deck fixtures of the three designed
// slide layouts of ticket #37 (D13, D19, D72, D81) and inspect only the PDF,
// the page images, stderr, stdout, the exit code and the output folder.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractText, getDocumentProxy } from "unpdf";
import { decodePng, expectReferenceImages, type Image } from "./reference-image";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures", "slide-layouts");
const gulfStyle = join(import.meta.dir, "..", "styles", "gulf", "style.json");

const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load
/** A block the PowerPoint file cannot write natively yet is written as plain text with this notice; no other stderr line is allowed. */
const PLAIN_TEXT_NOTICE = /^folio: .+:\d+: slide \d+: region "[a-z-]+": the PowerPoint file holds this [a-z-]+ as plain text$/;

/** The slide grid (D13): 1920 by 1080 units, and 16:9 points of a 13.333 by 7.5 inch page. */
const STAGE_WIDTH = 1920;
const PAGE_WIDTH_PT = (40 / 3) * 72;
const PAGE_HEIGHT_PT = 7.5 * 72;
/**
 * The approved slides' boxes, in grid units (the design round of #23, drawn at
 * 1280 by 720 px, so 1.5 units per px): the chart card from 795 to 1836 wide
 * and 66 to 1020 high; the timeline card from 84 to 1836 and 380 to 1020.
 */
const CHART_CARD = { left: 795, right: 1836, top: 66, bottom: 1020 };
const TIMELINE_CARD = { left: 84, right: 1836, top: 380, bottom: 1020 };
/** Between the chart slide's left column (to 729) and its card (from 795). */
const CHART_COLUMN_GAP_MIDDLE = 762;

let workDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-slide-layouts-"));
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

function fixtureSource(name: string): string {
  const source = join(workDir, `${name}.md`);
  copyFileSync(join(fixtures, `${name}.md`), source);
  return source;
}

function folio(...args: string[]) {
  const run = Bun.spawnSync(["bun", cli, ...args], { stdout: "pipe", stderr: "pipe" });
  return { exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
}

function expectOnlyPlainTextNotices(stderr: string): void {
  for (const line of stderr.split("\n").filter((l) => l !== "")) expect(line).toMatch(PLAIN_TEXT_NOTICE);
}

/** The 1-based line of the fixture that holds the marker text. */
function lineOf(name: string, marker: string): number {
  const index = readFileSync(join(fixtures, `${name}.md`), "utf8").split("\n").findIndex((line) => line.includes(marker));
  if (index < 0) throw new Error(`marker not in fixture ${name}: ${marker}`);
  return index + 1;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The bounds, in pixels, of the pixels of one colour in a page image, within a part of the page given in grid units. */
function boundsOf(image: Image, hex: string, from: { x: number; y: number }) {
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const scale = image.width / STAGE_WIDTH;
  const bounds = { minX: image.width, maxX: -1, minY: image.height, maxY: -1 };
  for (let y = Math.ceil(from.y * scale); y < image.height; y++) {
    for (let x = Math.ceil(from.x * scale); x < image.width; x++) {
      const at = (y * image.width + x) * 4;
      if (![0, 1, 2].every((c) => image.rgba[at + c] === rgb[c])) continue;
      bounds.minX = Math.min(bounds.minX, x);
      bounds.maxX = Math.max(bounds.maxX, x);
      bounds.minY = Math.min(bounds.minY, y);
      bounds.maxY = Math.max(bounds.maxY, y);
    }
  }
  return { ...bounds, scale };
}

/** A card box in a page image equals the expected box in grid units, to the nearest pixel. */
function expectBox(image: Image, hex: string, from: { x: number; y: number }, box: { left: number; right: number; top: number; bottom: number }): void {
  const found = boundsOf(image, hex, from);
  expect(Math.abs(found.minX - box.left * found.scale)).toBeLessThanOrEqual(1);
  expect(Math.abs(found.maxX + 1 - box.right * found.scale)).toBeLessThanOrEqual(1);
  expect(Math.abs(found.minY - box.top * found.scale)).toBeLessThanOrEqual(1);
  expect(Math.abs(found.maxY + 1 - box.bottom * found.scale)).toBeLessThanOrEqual(1);
}

const cardColour = () => (JSON.parse(readFileSync(gulfStyle, "utf8")) as { roles: Record<string, string> }).roles.card!;

// The text of each approved slide (the design round of #23), as the fixture writes it.
const SLIDE_TEXTS = [
  ["2026 in numbers", "Six clinics, one shorter wait", "Visits in 2026", "48,200", "up 12% on 2025", "Median wait", "19 min", "down from 27 min", "Clinics", "two new", "Seen within a day", "92%", "of walk-ins", "Evening slots", "1,340", "added since May"],
  ["Waiting times", "North Bay cut its wait the most: 43 to 22 minutes", "Saved at North Bay", "21 min", "Network median, 2026", "Minutes saved, 2025 to 2026", "North Bay", "Harbour", "Old Town", "Riverside", "Hillcrest", "East Quay", "9 min", "3 min"],
  ["Plan", "Evening clinics open across 2027", "Q1", "Q4", "Hire 12 nurses", "Evening slots at North Bay", "Harbour and Old Town", "Telehealth triage line", "Board review"],
];

describe("slide layouts", () => {
  test(
    "a deck with one slide per layout (tile grid, chart, timeline) builds to a three-page 16:9 PDF with each slide's text on its own page",
    async () => {
      const source = fixtureSource("three-layouts");
      const run = folio("build", source);
      expectOnlyPlainTextNotices(run.stderr);
      expect(run.exitCode).toBe(0);
      const pdf = await getDocumentProxy(new Uint8Array(readFileSync(join(workDir, "three-layouts", "three-layouts.pdf"))));
      expect(pdf.numPages).toBe(3);
      for (let n = 1; n <= 3; n++) {
        const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = (await pdf.getPage(n)).view;
        expect(Math.abs(x1 - x0 - PAGE_WIDTH_PT)).toBeLessThan(1);
        expect(Math.abs(y1 - y0 - PAGE_HEIGHT_PT)).toBeLessThan(1);
      }
      const pages = (await extractText(pdf, { mergePages: false })).text.map((page) => page.replace(/\s+/g, " "));
      SLIDE_TEXTS.forEach((texts, i) => {
        for (const words of texts) expect(pages[i]).toContain(words);
        // A slide's title is on its own page only.
        pages.forEach((page, j) => {
          if (j !== i) expect(page).not.toContain(texts[1]!);
        });
      });
      expect(existsSync(join(workDir, "three-layouts", "three-layouts.pptx"))).toBe(true);
    },
    BUILD_TIMEOUT_MS,
  );

  test("a region name that the layout does not have fails with the file, the line and the allowed regions; nothing is written", () => {
    const source = fixtureSource("unknown-region");
    const run = folio("build", source);
    expect(run.exitCode).not.toBe(0);
    expect(run.stderr).toContain(`folio: ${source}:${lineOf("unknown-region", ":::chart")}: slide 1: layout "tile-grid" has no region "chart" (regions of layout "tile-grid": title, tiles; speaker notes go in a :::notes block)\n`);
    expect(existsSync(join(workDir, "unknown-region"))).toBe(false);
  });

  test(
    "the chart card fills the chart slide's right column, and the timeline card its region, to the nearest pixel of the page image",
    () => {
      const source = fixtureSource("three-layouts");
      expect(folio("build", source).exitCode).toBe(0);
      const card = cardColour();
      // Right of the column gap, the only card-coloured pixels are the chart card's.
      expectBox(decodePng(join(workDir, "three-layouts", "three-layouts-page-2.png")), card, { x: CHART_COLUMN_GAP_MIDDLE, y: 0 }, CHART_CARD);
      // The timeline slide's only card is the timeline's.
      expectBox(decodePng(join(workDir, "three-layouts", "three-layouts-page-3.png")), card, { x: 0, y: 0 }, TIMELINE_CARD);
    },
    BUILD_TIMEOUT_MS,
  );

  const overflows = [
    { name: "title-too-long", region: "title", marker: ":::title" },
    // D81: a chart with more rows than its card holds keeps its row height, and the region overflows.
    { name: "chart-too-many-rows", region: "chart", marker: ":::chart" },
  ] as const;
  for (const { name, region, marker } of overflows) {
    test(`too much content in a region fails the overflow check, naming the slide and the region (${name}); nothing is written`, () => {
      const source = fixtureSource(name);
      const run = folio("build", source);
      expect(run.exitCode).not.toBe(0);
      expect(run.stderr).toMatch(new RegExp(`^folio: build check "overflow" failed: slide 1 at line ${lineOf(name, "::slide")}: region "${region}" at line ${lineOf(name, marker)} is clipped by \\d+\\.\\d mm$`, "m"));
      expect(existsSync(join(workDir, name))).toBe(false);
    }, BUILD_TIMEOUT_MS);
  }

  // D22: a tile or card whose content is taller than its share of the tiles region is not drawn under the next row: the overflow check names it.
  const tileOverflows = [
    { name: "tile-overflow-stat-row", what: "component \"stat-row\"", marker: "```stat-row" },
    { name: "tile-overflow-cards", what: "component \"card\"", marker: "::::card" },
  ] as const;
  for (const { name, what, marker } of tileOverflows) {
    test(`a tile or card that its content overflows, in the first row of the tiles region, fails the overflow check with the slide, its line and the region (${name}); nothing is written`, () => {
      const source = fixtureSource(name);
      const run = folio("build", source);
      expect(run.exitCode).not.toBe(0);
      expect(run.stderr).toMatch(
        new RegExp(`^folio: build check "overflow" failed: slide 1 at line ${lineOf(name, "::slide")}: ${escape(what)} at line ${lineOf(name, marker)} \\(inside (component "grid" at line \\d+, )?region "tiles" at line ${lineOf(name, "tiles")}\\) is clipped by \\d+\\.\\d mm$`, "m"),
      );
      expect(existsSync(join(workDir, name))).toBe(false);
    }, BUILD_TIMEOUT_MS);
  }

  // D22: any block in the tiles region, not only a stat row or a card grid, is clipped to its share and named by the overflow check (#37 review round 2).
  test("a paragraph taller than its share of the tiles region fails the overflow check with the slide and its line; nothing is written", () => {
    const source = fixtureSource("tile-overflow-paragraph");
    const run = folio("build", source);
    expect(run.exitCode).not.toBe(0);
    const paragraph = readFileSync(join(fixtures, "tile-overflow-paragraph.md"), "utf8").split("\n").findIndex((line) => line.startsWith("Sentence number 1 ")) + 1;
    expect(run.stderr).toMatch(new RegExp(`^folio: build check "overflow" failed: slide 1 at line ${lineOf("tile-overflow-paragraph", "::slide")}: .*line ${paragraph}.* is clipped by \\d+\\.\\d mm$`, "m"));
    expect(existsSync(join(workDir, "tile-overflow-paragraph"))).toBe(false);
  }, BUILD_TIMEOUT_MS);

  // D81: the chart region holds one bar chart, with an optional label above it; nothing else has a place in its two columns.
  test("a second bar chart in a chart region fails on its line; nothing is written", () => {
    const source = fixtureSource("chart-two-charts");
    const run = folio("build", source);
    expect(run.exitCode).not.toBe(0);
    const second = readFileSync(join(fixtures, "chart-two-charts.md"), "utf8").split("\n").lastIndexOf("```bar-chart") + 1;
    expect(run.stderr).toBe(`folio: ${source}:${second}: slide 1: region "chart" holds a second bar chart: a chart slide holds one; put the next chart on its own chart slide\n`);
    expect(existsSync(join(workDir, "chart-two-charts"))).toBe(false);
  });

  test("a paragraph or another component in a chart region, and a chart region with no bar chart, each fail on their line; nothing is written", () => {
    const source = fixtureSource("chart-other-blocks");
    const run = folio("build", source);
    expect(run.exitCode).not.toBe(0);
    const at = (marker: string) => `folio: ${source}:${lineOf("chart-other-blocks", marker)}`;
    expect(run.stderr).toBe(
      [
        `${at(":::chart")}: slide 1: region "chart" holds no bar chart: write one bar-chart block in it`,
        `${at("Waits fell")}: slide 1: region "chart" takes one bar chart and an optional label above it, not a paragraph`,
        `${at("```timeline")}: slide 1: region "chart" takes one bar chart and an optional label above it, not a timeline`,
        "",
      ].join("\n"),
    );
    expect(existsSync(join(workDir, "chart-other-blocks"))).toBe(false);
  });

  // #81: a bar chart that fails its own check is still the region's chart; the field problem is the one reason.
  test("a bar chart with an unknown field in a chart region fails with that field's problem only", () => {
    const source = fixtureSource("chart-bad-field");
    const run = folio("build", source);
    expect(run.exitCode).toBe(1);
    const lines = run.stderr.split("\n").filter((line) => line !== "");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toStartWith(`folio: ${source}:${lineOf("chart-bad-field", "colour:")}: component "bar-chart", field "colour": unknown field`);
    expect(existsSync(join(workDir, "chart-bad-field"))).toBe(false);
  });

  test("the command's help lists the three layouts with their regions", () => {
    const run = folio("describe");
    expect(run.exitCode).toBe(0);
    for (const [layout, regions] of [
      ["tile-grid", "title (required), tiles (required)"],
      ["chart", "chart (required)"],
      ["timeline", "title (required), timeline (required)"],
    ] as const) {
      expect(run.stdout).toMatch(new RegExp(`^${escape(layout)}: .+; regions: ${escape(regions)}$`, "m"));
    }
  });

  // T5: the look of the approved slides (styles/gulf/DESIGN.md, D74, D81) and a worst case per layout.
  test("the three layouts in Gulf equal their stored reference images", () => expectReferenceImages("slide-layouts/three-layouts", "slide-layouts-gulf"), BUILD_TIMEOUT_MS);
  test("the worst-case tile grid slide in Gulf equals its stored reference image", () => expectReferenceImages("slide-layouts/worst-case-tile-grid", "slide-layouts-worst-case-tile-grid-gulf"), BUILD_TIMEOUT_MS);
  test("the worst-case chart slide in Gulf equals its stored reference image", () => expectReferenceImages("slide-layouts/worst-case-chart", "slide-layouts-worst-case-chart-gulf"), BUILD_TIMEOUT_MS);
  test("the worst-case timeline slide in Gulf equals its stored reference image", () => expectReferenceImages("slide-layouts/worst-case-timeline", "slide-layouts-worst-case-timeline-gulf"), BUILD_TIMEOUT_MS);
});
