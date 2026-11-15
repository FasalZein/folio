// T1: the command is the test seam. These tests run `folio build` and
// `folio describe` as subprocesses on timeline fixtures (#32, D66, D79) and
// inspect only the PDF text, the page images, stderr, the exit code and the
// output folder.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractText, getDocumentProxy } from "unpdf";
import { decodePng, expectReferenceImages } from "./reference-image";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures", "timeline");
const gulfStyle = join(import.meta.dir, "..", "styles", "gulf", "style.json");

const BUILD_TIMEOUT_MS = 60_000;

let workDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-timeline-"));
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

// The five-phases fixture: every phase name and item line, and the quarter labels of its date grid (D79).
const PHASES = ["Hire 12 nurses", "Evening slots at North Bay", "Harbour and Old Town", "Telehealth triage line", "Board review"];
const ITEMS = ["Post the roles", "Interview"];
const QUARTERS = ["Q1", "Q2", "Q3", "Q4"];

const PX_PER_MM = 150 / 25.4;
/** How far a pixel may be from the paper colour per channel and still count as paper. */
const PAPER_TOLERANCE = 2;
const MM_PER_A4_WIDTH = 210;

/** An sRGB colour "#rrggbb" as three numbers. */
const rgbOf = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const near = (a: number[], b: number[], by: number) => a.every((v, i) => Math.abs(v - b[i]!) <= by);

describe("timeline", () => {
  test(
    "five phases build in Gulf on an A4 page, with every phase name, item and date label in the PDF text",
    async () => {
      const source = fixtureSource("five-phases");
      const run = folio("build", source);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const text = await pdfText(join(workDir, "five-phases", "five-phases.pdf"));
      for (const words of [...PHASES, ...ITEMS, ...QUARTERS]) expect(text).toContain(words);
      // The phases cross no year, so the labels name no year.
      expect(text).not.toContain("Q1 2027");
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "the drawn timeline is as wide as its region, the column between the page margins, to the nearest pixel of the page image",
    () => {
      const source = fixtureSource("five-phases");
      expect(folio("build", source).exitCode).toBe(0);
      const image = decodePng(join(workDir, "five-phases", "five-phases-page-1.png"));
      const roles = (JSON.parse(readFileSync(gulfStyle, "utf8")) as { roles: Record<string, string> }).roles;
      const mm = (role: string) => Number(/^([\d.]+)mm$/.exec(roles[role]!)![1]);
      const left = mm("page-margin-left") * PX_PER_MM;
      const right = (MM_PER_A4_WIDTH - mm("page-margin-right")) * PX_PER_MM;

      // The timeline's band: the pixel rows that hold a pill (tile or panel colour).
      // In them, every pixel that is not paper is the timeline's card or its contents.
      // The card is white, 12 levels from the Gulf paper per channel, so the paper match is tight.
      const paper = rgbOf(roles.paper!);
      const pills = [rgbOf(roles.tile!), rgbOf(roles.panel!)];
      const pixel = (x: number, y: number) => [0, 1, 2].map((c) => image.rgba[(y * image.width + x) * 4 + c]!);
      let minX = image.width;
      let maxX = -1;
      let bandRows = 0;
      for (let y = 0; y < image.height; y++) {
        let row = false;
        for (let x = 0; x < image.width && !row; x++) row = pills.some((p) => near(pixel(x, y), p, 6));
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

  test(
    "a timeline whose rows are too short for text at the smallest type role fails the build with file, line and component",
    () => {
      const source = fixtureSource("too-many-phases");
      const run = folio("build", source);
      expect(run.exitCode).not.toBe(0);
      expect(run.stderr).toMatch(
        new RegExp(`build check "diagram text" failed: ${source.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:${lineOf("too-many-phases", "\`\`\`timeline")}: component "timeline": text "Phase 1" is [\\d.]+ px, smaller than the smallest type role "label" \\([\\d.]+ px\\)`),
      );
      expect(existsSync(join(workDir, "too-many-phases"))).toBe(false);
    },
    BUILD_TIMEOUT_MS,
  );

  const fieldErrors = [
    { name: "ends-before-start", marker: "end: 2027-02", field: "phases[1].end", reason: "the phase ends in 2027-02, before it starts in 2027-05" },
    // A missing field points at the list item that should hold it.
    { name: "missing-field", marker: "- name: Evening slots", field: "phases[1].start", reason: 'missing (a month written YYYY-MM, such as "2027-01")' },
    { name: "bad-month", marker: "start: 2027-13", field: "phases[0].start", reason: '"2027-13" is not a month (a month written YYYY-MM, such as "2027-01")' },
    // An item line is plain text (D79): a data key there names its own reason, not an internal value.
    { name: "item-data-key", marker: "items: [!data", field: "phases[0].items[0]", reason: "takes no data key (an item line is plain text; write the words in the line)" },
    // YAML reads true as a yes/no value: the reason gives the quotes hint of a text field.
    { name: "item-yes-no", marker: "items: [true]", field: "phases[0].items[0]", reason: 'true is not a line of text (write it in quotes: "true")' },
    // An empty line is no text: the reason gives the form a text line list takes.
    { name: "item-empty", marker: 'items: ["Post the roles", ""]', field: "phases[0].items[1]", reason: '"" is not a line of text (a list of text lines, such as ["Post the roles", "Interview"])' },
    { name: "two-current", marker: "current: true", field: "phases[1].current", reason: 'only one phase can be current, and phases[0] ("Hire 12 nurses") is current already', after: "- name: Evening slots" },
  ] as const;

  for (const error of fieldErrors) {
    test(`${error.name}: the build fails with file, line, component, field and reason`, () => {
      const source = fixtureSource(error.name);
      const run = folio("build", source);
      expect(run.exitCode).not.toBe(0);
      const from = "after" in error ? lineOf(error.name, error.after) : 0;
      expect(run.stderr).toBe(`folio: ${source}:${lineOf(error.name, error.marker, from)}: component "timeline", field "${error.field}": ${error.reason}\n`);
      expect(existsSync(join(workDir, error.name))).toBe(false);
    });
  }

  test(
    "a deck slide with a timeline builds: the PowerPoint file holds it as plain text in the PDF text order, and the labels add the year when the phases cross one",
    async () => {
      const source = fixtureSource("deck");
      const run = folio("build", source);
      expect(run.stderr).toBe(`folio: ${source}:${lineOf("deck", "\`\`\`timeline")}: slide 1: region "statement": the PowerPoint file holds this timeline as plain text\n`);
      expect(run.exitCode).toBe(0);
      expect(existsSync(join(workDir, "deck", "deck.pptx"))).toBe(true);
      const text = await pdfText(join(workDir, "deck", "deck.pdf"));
      for (const words of ["Q1 2027", "Q4 2027", "Q1 2028", "Hire 12 nurses", "Evening slots", "Board review"]) expect(text).toContain(words);
    },
    BUILD_TIMEOUT_MS,
  );

  // T5: the look of styles/gulf/DESIGN.md "Diagram rules" and the approved timeline slide (D74), on a page and in a slide region.
  test("the five-phase timeline on an A4 page in Gulf equals its stored reference image", () => expectReferenceImages("timeline/five-phases", "timeline-five-phases-gulf"), BUILD_TIMEOUT_MS);
  test("the deck timeline in Gulf equals its stored reference image", () => expectReferenceImages("timeline/deck", "timeline-deck-gulf"), BUILD_TIMEOUT_MS);
  // D80: a name that does not fit in its pill sits after it, or before it at the card's end; item lines run past a narrow pill to the card's edge.
  test("the worst-case timeline in Gulf equals its stored reference image", () => expectReferenceImages("timeline/worst-case", "timeline-worst-case-gulf"), BUILD_TIMEOUT_MS);
  // D80: the approved timeline slide's text (#32) on the timeline slide layout (#37), with and without item lines.
  test("the approved timeline slide in Gulf equals its stored reference image", () => expectReferenceImages("timeline/approved-slide", "timeline-approved-slide-gulf"), BUILD_TIMEOUT_MS);
  test("the approved timeline slide with items in Gulf equals its stored reference image", () => expectReferenceImages("timeline/approved-slide-items", "timeline-approved-slide-items-gulf"), BUILD_TIMEOUT_MS);
  // D80: in a deck region the row fit counts the item lines, and the PDF keeps the reading order of the plain-text copy (text parity).
  test("a deck timeline with items in Gulf equals its stored reference image", () => expectReferenceImages("timeline/deck-items", "timeline-deck-items-gulf"), BUILD_TIMEOUT_MS);

  test(
    "worst case: every phase name, placed in, after or before its pill, and every item line are in the PDF text",
    async () => {
      const source = fixtureSource("worst-case");
      const run = folio("build", source);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const text = await pdfText(join(workDir, "worst-case", "worst-case.pdf"));
      for (const words of ["Hire 12 nurses for the evening rota", "Post the roles on the regional health board site and in the nursing journals", "Telehealth", "Évaluation du conseil d'Ørestad", "Board review of the evening clinics", "Q4 2028"]) expect(text).toContain(words);
    },
    BUILD_TIMEOUT_MS,
  );

  // T3, D22, D17: a diagram whose text leaves the diagram, or whose quarter labels are wider than their quarters,
  // fails the build. On a page Chrome would otherwise shrink the whole page to fit and still cut the text.
  const fitErrors = [
    { name: "long-name-one-pager", text: "Agree the evening rota", reason: "runs [\\d.]+ px past the diagram's edge; give it a shorter text or the diagram more room" },
    { name: "long-name-report", text: "Agree the evening rota", reason: "runs [\\d.]+ px past the diagram's edge; give it a shorter text or the diagram more room" },
    // The name fits in its pill at a wide screen, but at the printed column it fits on neither side (the placement must be measured at the printed width).
    { name: "wide-name-one-pager", text: "Long name", reason: "runs [\\d.]+ px past the diagram's edge; give it a shorter text or the diagram more room" },
    { name: "wide-name-report", text: "Long name", reason: "runs [\\d.]+ px past the diagram's edge; give it a shorter text or the diagram more room" },
    { name: "five-years", text: "Q1 2027", reason: "is [\\d.]+ px wide, wider than its [\\d.]+ px on the grid \\(and \\d+ more labels\\); give the diagram fewer columns or more room" },
  ] as const;
  for (const error of fitErrors) {
    test(
      `${error.name}: the build fails with the diagram fit check, naming file, line and component`,
      () => {
        const source = fixtureSource(error.name);
        const run = folio("build", source);
        expect(run.exitCode).not.toBe(0);
        const escaped = source.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        expect(run.stderr).toMatch(new RegExp(`build check "diagram fit" failed: ${escaped}:${lineOf(error.name, "\`\`\`timeline")}: component "timeline": text "${error.text}[^"]*" ${error.reason}`));
        expect(existsSync(join(workDir, error.name))).toBe(false);
      },
      BUILD_TIMEOUT_MS,
    );
  }

  test(
    "a report with 40 phases builds: the names of last-month pills sit before their pills, inside the card, at the printed width",
    async () => {
      const source = fixtureSource("many-phases-report");
      const run = folio("build", source);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const text = await pdfText(join(workDir, "many-phases-report", "many-phases-report.pdf"));
      for (const words of ["Phase 12", "Phase 24", "Phase 36"]) expect(text).toContain(words);
    },
    BUILD_TIMEOUT_MS,
  );

  // #56: a current phase's name placed outside its short pill is ink on the card, a pair that passes the contrast check.
  test(
    "a short current phase whose name sits outside its pill passes the contrast check",
    async () => {
      const source = fixtureSource("current-name-outside");
      const run = folio("build", source);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      expect(await pdfText(join(workDir, "current-name-outside", "current-name-outside.pdf"))).toContain("Agree the evening rota");
    },
    BUILD_TIMEOUT_MS,
  );

  test("folio describe documents the timeline: its phase fields, the month form and the items", () => {
    const run = folio("describe", "timeline");
    expect(run.stderr).toBe("");
    expect(run.exitCode).toBe(0);
    for (const line of [
      "form: fenced block",
      "  phases: list, required, each item has:",
      "    name: text, required",
      "    start: month, required, written YYYY-MM",
      "    end: month, required, written YYYY-MM",
      "    current: flag, optional, true or false",
      "    items: text-list, optional, one line of text per entry",
      "variants: plain",
      "```timeline",
    ]) {
      expect(run.stdout).toContain(line);
    }
  });
});
