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

const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load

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
  // D84: a unit that starts with a symbol prints tight after the value; one that starts with a letter after a space.
  test(
    "a unit that starts with a digit prints after a space, so the value and the unit stay two numbers (D84)",
    async () => {
      const run = folio("build", fixtureSource("digit-unit"));
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const text = await pdfText(join(workDir, "digit-unit", "digit-unit.pdf"));
      expect(text).toContain("21 2x");
      expect(text).not.toContain("212x");
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a unit that starts with a symbol prints right after each value, with no space (D84)",
    async () => {
      const run = folio("build", fixtureSource("percent"));
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const text = await pdfText(join(workDir, "percent", "percent.pdf"));
      for (const words of ["21%", "9%", "3%"]) expect(text).toContain(words);
      expect(text).not.toContain("21 %");
    },
    BUILD_TIMEOUT_MS,
  );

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
    "D82: values written with group separators, in the source and in the data file, rank by their number and print as written",
    async () => {
      const run = folio("build", fixtureSource("commas"));
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const text = await pdfText(join(workDir, "commas", "commas.pdf"));
      // Source order Harbour, North Bay, Old Town; ranked by value: North Bay, Old Town (1,234.5 from the data file), Harbour.
      expect(text).toContain("North Bay Harbour");
      for (const words of ["1,250,000", "984,321.5", "1,234.5"]) expect(text).toContain(words);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "D98: quoted values print as written, a decimal's last zero and every digit of a 20-digit number",
    async () => {
      const run = folio("build", fixtureSource("quoted-values"));
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const text = await pdfText(join(workDir, "quoted-values", "quoted-values.pdf"));
      for (const words of ["3.50", "12345678901234567890"]) expect(text).toContain(words);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a list in brackets with a space after each comma, [14, 900, 3], is three values and builds",
    async () => {
      const run = folio("build", fixtureSource("flow-spaced"));
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      expect(await pdfText(join(workDir, "flow-spaced", "flow-spaced.pdf"))).toContain("Harbour North Bay Old Town");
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
    // D77: a mark is the takeaway's grey part only.
    { name: "mark-elsewhere", marker: "name: Minutes saved, :mark", field: "series[0].name", reason: "a :mark is allowed only in the takeaway, where it draws the second part of the title; write these words without it" },
    { name: "label-no-highlight", marker: "highlight-label:", field: "highlight-label", reason: 'a highlight label needs its highlight: add "highlight"' },
    { name: "missing-key", marker: "values: [21, !data", field: "series[0].values[1]", reason: 'data key "waits.riverside": not found in data file waits.yaml' },
    // D82: commas must group the digits in threes.
    { name: "bad-commas", marker: '- "1,2,3"', field: "series[0].values[1]", reason: '"1,2,3" is not a number: commas must group the digits in threes, such as 14,900 or 1,250,000' },
    // D82: in a YAML flow list an unquoted 14,900 reads as two values, 14 and 900; with three categories the count would pass and draw a wrong chart.
    { name: "flow-comma", marker: "values: [14,900, 3]", field: "series[0].values[1]", reason: 'in a list in brackets, "14,900" reads as two values, 14 and 900; write a number with commas in quotes ("14,900") or one entry per line' },
    // A value past the largest number folio can read fails at its field.
    { name: "too-large", marker: "- 1e400", field: "series[0].values[1]", reason: "is too large to draw; give a value under 1e308" },
    // A number in quotes with 401 digits reads as a number and is still past the largest one.
    { name: "too-many-digits", marker: '- "1000', field: "series[0].values[1]", reason: "is too large to draw; give a value under 1e308" },
    // D98: an unquoted YAML number that would print differently from the source fails and says to quote it.
    { name: "unquoted-decimal", marker: "- 3.50", field: "series[0].values[1]", reason: 'the unquoted number 3.50 would print as 3.5; write it in quotes ("3.50") to print it as written' },
    // D98: quoted, 1e3 is not a number a number field takes, so the reason gives the digits it would print instead of quotes.
    { name: "unquoted-exponent", marker: "- 1e3", field: "series[0].values[1]", reason: 'the unquoted number 1e3 would print as 1000; a number field takes digits, so write the number as it should print, such as "1000"' },
    // D98: a text field takes any quoted text, so there the reason still says to quote it.
    { name: "unquoted-exponent-text", marker: "total: 1e3", field: "total", reason: 'the unquoted number 1e3 would print as 1000; write it in quotes ("1e3") to print it as written' },
    // D77: a mark in the takeaway needs its closing "]", or its raw text would print.
    { name: "unclosed-then-closed", marker: "takeaway:", field: "takeaway", reason: '":mark[" has no closing "]"; end the marked words with "]"' },
    { name: "unclosed-mark", marker: "takeaway:", field: "takeaway", reason: '":mark[" has no closing "]"; end the marked words with "]"' },
    // A word is not a number: the reason gives the form a number list takes.
    { name: "not-number", marker: "- many", field: "series[0].values[1]", reason: '"many" is not a number (a list of numbers, such as [21, 9.5, "1,250", !data waits.harbour])' },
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
    "D81: a bar chart in a region of another deck layout is not shrunk; the build fails the overflow check with slide, line and region, and writes nothing",
    () => {
      const run = folio("build", fixtureSource("deck"));
      expect(run.exitCode).not.toBe(0);
      expect(run.stderr).toMatch(new RegExp(`^folio: build check "overflow" failed: slide 1 at line ${lineOf("deck", "::slide")}: region "statement" at line ${lineOf("deck", ":::statement")} is clipped by \\d+\\.\\d mm$`, "m"));
      expect(existsSync(join(workDir, "deck"))).toBe(false);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "the takeaway's marked words print in place, and the highlight tile takes its highlight-label (D77, D78)",
    async () => {
      const run = folio("build", fixtureSource("page"));
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const text = await pdfText(join(workDir, "page", "page.pdf"));
      expect(text).toContain("North Bay cut its wait the most: 43 to 22 minutes");
      expect(text).toContain("Saved at North Bay 21 min");
      expect(text).not.toContain(":mark");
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

  test(
    "#118: a short name with wide letters gets a name column as wide as its measured width, and builds",
    async () => {
      const run = folio("build", fixtureSource("short-wide-name"));
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      expect(await pdfText(join(workDir, "short-wide-name", "short-wide-name.pdf"))).toContain("Alpha Beta Gamma");
    },
    BUILD_TIMEOUT_MS,
  );

  // #118: the names are measured in the body font file, as Chrome draws them, so a name that fits in Chrome builds.
  // A per-letter estimate of a sans face measured this name narrower than Hanken Grotesk draws it, and the name ran past the edge.
  test(
    "#118: a name of letters wider in the body face than a sans estimate gets its measured width, and builds",
    async () => {
      const run = folio("build", fixtureSource("many-wide-letters"));
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      expect(await pdfText(join(workDir, "many-wide-letters", "many-wide-letters.pdf"))).toContain("Brrrrrrrrrrrrrrrrrrr Beta Gamma");
    },
    BUILD_TIMEOUT_MS,
  );

  // T5: the Gulf drawing on an A4 page, with the approved slide's text (bars written out of rank order), and the worst case.
  test("the bar chart on an A4 page in Gulf equals its stored reference image", () => expectReferenceImages("bar-chart/page", "bar-chart-page-gulf"), BUILD_TIMEOUT_MS);
  test("the worst-case bar chart in Gulf equals its stored reference images", () => expectReferenceImages("bar-chart/worst-case", "bar-chart-worst-case-gulf"), BUILD_TIMEOUT_MS);
  // T5, D101: mixed signs (Eurostat tec00115) on an A4 page: negative bars left of the zero line, each value outside its own bar end, names in one column.
  test("D101: a bar chart with negative values on an A4 page in Gulf equals its stored reference image", () => expectReferenceImages("bar-chart/negative", "bar-chart-negative-gulf"), BUILD_TIMEOUT_MS);

  test(
    "D101, D82: negative values rank last and print as written, with their minus",
    async () => {
      const run = folio("build", fixtureSource("negative"));
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const text = await pdfText(join(workDir, "negative", "negative.pdf"));
      expect(text).toContain("Spain France Poland Czechia Sweden Germany Estonia Ireland");
      for (const words of ["2.4%", "0.0%", "-0.2%", "-3.3%", "Germany, 2023 -1.0%", "EU average, 2023 0.4%"]) expect(text).toContain(words);
    },
    BUILD_TIMEOUT_MS,
  );
});
