// T1: the command is the test seam. These tests run `folio build` as a
// subprocess on bar chart fixtures (#35, D16, D17, D20, D39, D68, D69) and
// inspect only the PDF text, the page images, stderr, the exit code and the
// output folder.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractText, getDocumentProxy } from "unpdf";
import { decodePng, expectReferenceImages } from "./reference-image";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures", "bar-chart");
const gulfDir = join(import.meta.dir, "..", "styles", "gulf");

const BUILD_TIMEOUT_MS = 60_000;

let workDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-bar-chart-"));
  copyFileSync(join(fixtures, "waits.yaml"), join(workDir, "waits.yaml"));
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

/** The 1-based line of the fixture that holds the marker text. */
function lineOf(name: string, marker: string): number {
  const index = readFileSync(join(fixtures, `${name}.md`), "utf8").split("\n").findIndex((line) => line.includes(marker));
  if (index < 0) throw new Error(`marker not in fixture ${name}: ${marker}`);
  return index + 1;
}

async function pdfText(path: string): Promise<string> {
  const pdf = await getDocumentProxy(new Uint8Array(readFileSync(path)));
  return (await extractText(pdf, { mergePages: true })).text.replace(/\s+/g, " ");
}

// The waits fixture. "9 min" is Harbour's value, read from the data file by key (D20); the total is a data key too.
const CATEGORIES = ["North Bay", "Harbour", "Old Town", "Riverside", "Hillcrest", "East Quay"];
const VALUES = ["21 min", "9 min", "7 min", "6 min", "5 min", "3 min"];
const TAKEAWAY = "North Bay cut its wait the most, 43 to 22 minutes";

const rgbOf = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const COLOUR_TOLERANCE = 2;

/** How many pixels of the page image are this colour. */
function pixelsOf(png: string, hex: string): number {
  const image = decodePng(png);
  const colour = rgbOf(hex);
  let count = 0;
  for (let i = 0; i < image.width * image.height; i++) {
    if (colour.every((v, c) => Math.abs(image.rgba[i * 4 + c]! - v) <= COLOUR_TOLERANCE)) count++;
  }
  return count;
}

describe("bar chart", () => {
  test(
    "a bar chart builds in Gulf with every category, every value and the takeaway in the PDF text, a data key's value among them",
    async () => {
      const run = folio("build", fixtureSource("waits"));
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const text = await pdfText(join(workDir, "waits", "waits.pdf"));
      for (const words of [...CATEGORIES, ...VALUES, TAKEAWAY, "Network median, 2026 19 min"]) expect(text).toContain(words);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "with two series each series is named in place on its first bar",
    async () => {
      const run = folio("build", fixtureSource("two-series"));
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const text = await pdfText(join(workDir, "two-series", "two-series.pdf"));
      for (const words of ["2025: 43 min", "2026: 22 min", "30 min", "21 min", "25 min", "18 min", "Old Town"]) expect(text).toContain(words);
    },
    BUILD_TIMEOUT_MS,
  );

  const fieldErrors = [
    // D69: a chart with no takeaway fails the schema check; a missing top-level field points at the fence.
    { name: "no-takeaway", marker: "```bar-chart", field: "takeaway", reason: "missing (text)" },
    // D20: a missing data key fails as it does in a text field.
    { name: "missing-key", marker: "values: [21, !data", field: "series[0].values[1]", reason: 'data key "waits.riverside": not found in data file waits.yaml' },
  ];
  for (const { name, marker, field, reason } of fieldErrors) {
    test(
      `${name}: the build fails with file, line, component, field and reason, and writes nothing`,
      () => {
        const source = fixtureSource(name);
        const run = folio("build", source);
        expect(run.exitCode).not.toBe(0);
        expect(run.stderr).toContain(`${source}:${lineOf(name, marker)}: component "bar-chart", field "${field}": ${reason}\n`);
        expect(existsSync(join(workDir, name))).toBe(false);
      },
      BUILD_TIMEOUT_MS,
    );
  }

  test(
    "a bar chart in a deck region builds; its PowerPoint form is the plain-text copy and the build's text parity check passes",
    () => {
      const run = folio("build", fixtureSource("deck"));
      // The only stderr line is the plain-text notice; a text parity or overflow failure would be a stderr line and a non-zero exit.
      const lines = run.stderr.split("\n").filter((line) => line !== "");
      expect(lines).toEqual([`folio: ${join(workDir, "deck.md")}:${lineOf("deck", "```bar-chart")}: slide 1: region "statement": the PowerPoint file holds this bar-chart as plain text`]);
      expect(run.exitCode).toBe(0);
      expect(existsSync(join(workDir, "deck", "deck.pptx"))).toBe(true);
    },
    BUILD_TIMEOUT_MS,
  );

  // Criterion 4, read from D74 (main session): Gulf bars use the panel and tile roles, not accent.
  for (const { roleName, bars } of [
    { roleName: "panel", bars: "the highlight bar" },
    { roleName: "tile", bars: "the other bars" },
  ]) {
    test(
      `a style with another ${roleName} value draws ${bars} in that colour, with no change to the source (D14)`,
      () => {
        const gulf = JSON.parse(readFileSync(join(gulfDir, "style.json"), "utf8")) as { name: string; roles: Record<string, string> };
        // Ink sits on the tile colour (the highlight tile), so the tile stand-in is a light colour that keeps the contrast check.
        const red = roleName === "tile" ? "#f2c4b8" : "#c0392b";
        const styleDir = join(workDir, `red-${roleName}`);
        mkdirSync(styleDir);
        cpSync(join(gulfDir, "fonts"), join(styleDir, "fonts"), { recursive: true });
        writeFileSync(join(styleDir, "style.json"), JSON.stringify({ ...gulf, roles: { ...gulf.roles, [roleName]: red } }));

        const source = fixtureSource("waits");
        expect(folio("build", source).exitCode).toBe(0);
        const gulfImage = join(workDir, "waits", "waits-page-1.png");
        const gulfPixels = pixelsOf(gulfImage, gulf.roles[roleName]!);
        expect(pixelsOf(gulfImage, red)).toBe(0);

        const run = folio("build", source, "--style", styleDir);
        expect(run.stderr).toBe("");
        expect(run.exitCode).toBe(0);
        const redImage = join(workDir, "waits", "waits-page-1.png");
        // The bars (and, for tile, the highlight tile) change colour with the role.
        expect(gulfPixels).toBeGreaterThan(1000);
        expect(pixelsOf(redImage, red)).toBe(gulfPixels);
        expect(pixelsOf(redImage, gulf.roles[roleName]!)).toBe(0);
      },
      BUILD_TIMEOUT_MS * 2,
    );
  }

  test(
    "a chart in a place too narrow for its plot fails the diagram text check with file, line and component, and writes nothing (D66)",
    () => {
      const source = fixtureSource("narrow");
      const run = folio("build", source);
      expect(run.exitCode).not.toBe(0);
      expect(run.stderr).toMatch(new RegExp(`build check "diagram text" failed: ${source.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:${lineOf("narrow", "\`\`\`bar-chart")}: component "bar-chart": text ".+" is [\\d.]+ px, smaller than the smallest type role`));
      expect(existsSync(join(workDir, "narrow"))).toBe(false);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "the worst case (12 categories, long names, big values) builds with every name and value in the PDF text",
    async () => {
      const run = folio("build", fixtureSource("worst-case"));
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const text = await pdfText(join(workDir, "worst-case", "worst-case.pdf"));
      // Long names wrap on the axis (Craft floor: wrap before truncating); the PDF text joins the lines with a space.
      for (const words of ["Saint Bartholomew's Outpatient Department", "Harbourside Community Health Centre", "Ørestad Évaluation Clinic", "1250000 visits", "7 visits", "All clinics, 2026 3594321 visits"]) expect(text).toContain(words);
    },
    BUILD_TIMEOUT_MS,
  );

  // T5: the Gulf drawing on an A4 page, with the approved slide's text (bars written out of rank order), and the worst case.
  test("the bar chart on an A4 page in Gulf equals its stored reference image", () => expectReferenceImages("bar-chart/page", "bar-chart-page-gulf"), BUILD_TIMEOUT_MS);
  test("the worst-case bar chart in Gulf equals its stored reference images", () => expectReferenceImages("bar-chart/worst-case", "bar-chart-worst-case-gulf"), BUILD_TIMEOUT_MS);
});
