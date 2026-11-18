// T1: the command is the test seam. These tests run `folio build` on deck
// sources (D19: a deck is its own file, each slide names a layout; D13: a
// 1920 by 1080 stage; D22: each slide is one fixed page) and inspect the PDF,
// the page images, the HTML file, stderr, the exit code and the output folder.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractText, getDocumentProxy } from "unpdf";
import { strFromU8, unzipSync } from "fflate";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures", "deck");
const fixtureStyleDir = join(import.meta.dir, "fixtures", "styles", "harbour");
const reportSource = join(import.meta.dir, "fixtures", "report", "report.md");
const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load
// PowerPoint's 16:9 slide for the 1920 by 1080 grid: 13.333 x 7.5 in, so 960 x 540 pt.
const SLIDE_PT = { width: (40 / 3) * 72, height: 7.5 * 72 };
const PT_TOLERANCE = 1;
// Page images are drawn at 150 dots per inch.
const SLIDE_PX = { width: Math.round((40 / 3) * 150), height: Math.round(7.5 * 150) };
const LAYOUTS = "layouts: cover, statement, tile-grid, chart, timeline, data-table";

/**
 * A deck build prints a notice for each region block that its PowerPoint file
 * holds only as plain text (src/deck-pptx.ts). Any other stderr line fails.
 */
const PLAIN_TEXT_NOTICE = /^folio: .+:\d+: slide \d+: region "[^"]+": the PowerPoint file holds this [\w-]+ as plain text$/;
function expectOnlyPlainTextNotices(stderr: string): void {
  for (const line of stderr.split("\n").filter((l) => l !== "")) expect(line).toMatch(PLAIN_TEXT_NOTICE);
}

let workDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-deck-"));
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

function folio(...args: string[]) {
  const run = Bun.spawnSync(["bun", cli, ...args], { stdout: "pipe", stderr: "pipe" });
  return { exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
}

/** Copies a deck fixture into the work folder and returns the copy's path. */
function fixtureSource(name: string): string {
  const dir = join(workDir, name);
  mkdirSync(dir, { recursive: true });
  const source = join(dir, `${name}.md`);
  copyFileSync(join(fixtures, `${name}.md`), source);
  return source;
}

function fixtureLines(name: string): string[] {
  return readFileSync(join(fixtures, `${name}.md`), "utf8").split("\n");
}

/** The 1-based line of the fixture that holds the marker text, from the nth match (1-based). */
function lineOf(name: string, marker: string, nth = 1): number {
  const matches = fixtureLines(name).flatMap((line, i) => (line.includes(marker) ? [i + 1] : []));
  const line = matches[nth - 1];
  if (line === undefined) throw new Error(`marker not in fixture ${name} ${nth} times: ${marker}`);
  return line;
}

/** The text between a :::notes line and its closing ::: line, for every notes block of a fixture. */
function notesOf(name: string): string[] {
  const lines = fixtureLines(name);
  return lines.flatMap((line, i) => (line === ":::notes" ? [lines[i + 1] ?? ""] : []));
}

/** The speaker notes text of slide n of a .pptx, one line per paragraph, or "" when the slide has no notes slide. */
function pptxNotes(path: string, n: number): string {
  const pptx = unzipSync(new Uint8Array(readFileSync(path)));
  const rels = strFromU8(pptx[`ppt/slides/_rels/slide${n}.xml.rels`]!);
  const target = /Target="\.\.\/notesSlides\/([^"]+)"/.exec(rels)?.[1];
  if (target === undefined) return "";
  const xml = strFromU8(pptx[`ppt/notesSlides/${target}`]!);
  return [...xml.matchAll(/<a:p>([\s\S]*?)<\/a:p>/g)].map(([, p]) => [...p!.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(([, text]) => text).join("")).join("\n");
}

/** The width and height of a PNG file, from its IHDR chunk. */
function pngSize(path: string): { width: number; height: number } {
  const bytes = readFileSync(path);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

type StyleData = { roles: Record<string, unknown> };

/** Copies the fixture style to the work folder, changes its data, and returns the copy's folder. */
function changedStyle(name: string, change: (style: StyleData) => void): string {
  const dir = join(workDir, "styles", name);
  cpSync(fixtureStyleDir, dir, { recursive: true });
  const style = JSON.parse(readFileSync(join(dir, "style.json"), "utf8")) as StyleData;
  change(style);
  writeFileSync(join(dir, "style.json"), JSON.stringify(style, null, 2));
  return dir;
}

/** Builds a copy of a source in its own folder with the given style and returns its page images, in page order. */
function pageImages(sourcePath: string, folder: string, style: string): Buffer[] {
  const dir = join(workDir, folder);
  mkdirSync(dir, { recursive: true });
  const source = join(dir, "source.md");
  copyFileSync(sourcePath, source);
  const run = folio("build", source, "--style", style);
  expectOnlyPlainTextNotices(run.stderr);
  expect(run.exitCode).toBe(0);
  const out = join(dir, "source");
  const images = readdirSync(out).filter((file) => file.endsWith(".png"));
  expect(images.length).toBeGreaterThan(0);
  return Array.from({ length: images.length }, (_, i) => readFileSync(join(out, `source-page-${i + 1}.png`)));
}

/**
 * Builds a copy of a source with the fixture style and returns the font size
 * in PDF points of each word on its first page, by the word.
 */
async function textSizes(sourcePath: string, folder: string): Promise<Map<string, number>> {
  const dir = join(workDir, folder);
  mkdirSync(dir, { recursive: true });
  const source = join(dir, "source.md");
  copyFileSync(sourcePath, source);
  const run = folio("build", source, "--style", fixtureStyleDir);
  expectOnlyPlainTextNotices(run.stderr);
  expect(run.exitCode).toBe(0);
  const pdf = await getDocumentProxy(new Uint8Array(readFileSync(join(dir, "source", "source.pdf"))));
  const content = await (await pdf.getPage(1)).getTextContent();
  const sizes = new Map<string, number>();
  for (const item of content.items) {
    // The vertical scale of the text matrix is the font size.
    if ("str" in item && item.str.trim() !== "") sizes.set(item.str.trim(), Math.hypot(item.transform[2], item.transform[3]));
  }
  return sizes;
}

describe("deck", () => {
  test(
    "a deck scales its text by the slide type scale: changing only the scale changes the deck's page images and not a report's",
    () => {
      const base = changedStyle("slide-base", () => {});
      const changed = changedStyle("slide-scale-changed", (s) => {
        // Only the slide type scale changes.
        s.roles["slide-type-scale"] = 1.25;
      });

      const deckBefore = pageImages(join(fixtures, "three-slides.md"), "deck-base", base);
      const deckAfter = pageImages(join(fixtures, "three-slides.md"), "deck-changed", changed);
      expect(deckAfter.length).toBe(deckBefore.length);
      expect(deckAfter.some((image, i) => !image.equals(deckBefore[i]!))).toBe(true);

      const reportBefore = pageImages(reportSource, "report-base", base);
      const reportAfter = pageImages(reportSource, "report-changed", changed);
      expect(reportAfter.length).toBe(reportBefore.length);
      reportAfter.forEach((image, i) => expect(image.equals(reportBefore[i]!)).toBe(true));
    },
    BUILD_TIMEOUT_MS * 4,
  );

  test(
    "a fourth-level heading and a stat row inside a slide region are drawn at their print size times the slide type scale",
    async () => {
      const scale = JSON.parse(readFileSync(join(fixtureStyleDir, "style.json"), "utf8")).roles["slide-type-scale"] as number;
      expect(scale).not.toBe(1);
      const deck = await textSizes(join(fixtures, "scaled-type.md"), "scaled-deck");
      const report = await textSizes(join(fixtures, "scaled-type-report.md"), "scaled-report");
      // The heading, a stat value (number role), a stat label (label role) and a stat caption (body role).
      for (const text of ["Oil", "214", "Nights", "every"]) {
        const print = report.get(text);
        const slide = deck.get(text);
        expect(print).toBeGreaterThan(0);
        expect(slide! / print!).toBeCloseTo(scale, 2);
      }
    },
    BUILD_TIMEOUT_MS * 2,
  );

  test("a style that lacks the slide type scale fails, naming the role and the style file; nothing is written", () => {
    const style = changedStyle("no-slide-scale", (s) => delete s.roles["slide-type-scale"]);
    const dir = join(workDir, "no-slide-scale");
    mkdirSync(dir, { recursive: true });
    const source = join(dir, "three-slides.md");
    copyFileSync(join(fixtures, "three-slides.md"), source);
    const run = folio("build", source, "--style", style);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toBe(`folio: style file ${join(style, "style.json")}: missing role: slide-type-scale\n`);
    expect(existsSync(join(dir, "three-slides"))).toBe(false);
  });

  test(
    "a three-slide deck builds to three 16:9 PDF pages and three page images, with no speaker notes in the PDF, the HTML or the page images",
    async () => {
      const source = fixtureSource("three-slides");
      const slides = fixtureLines("three-slides").filter((line) => line.startsWith("::slide{")).length;
      expect(slides).toBe(3);
      const run = folio("build", source);
      expectOnlyPlainTextNotices(run.stderr);
      expect(run.exitCode).toBe(0);

      const out = join(workDir, "three-slides", "three-slides");
      const pdf = await getDocumentProxy(new Uint8Array(readFileSync(join(out, "three-slides.pdf"))));
      expect(pdf.numPages).toBe(slides);
      for (let n = 1; n <= slides; n++) {
        const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = (await pdf.getPage(n)).view;
        expect(Math.abs(x1 - x0 - SLIDE_PT.width)).toBeLessThanOrEqual(PT_TOLERANCE);
        expect(Math.abs(y1 - y0 - SLIDE_PT.height)).toBeLessThanOrEqual(PT_TOLERANCE);
        expect(pngSize(join(out, `three-slides-page-${n}.png`))).toEqual(SLIDE_PX);
      }
      expect(existsSync(join(out, `three-slides-page-${slides + 1}.png`))).toBe(false);

      // Each slide's text is on its own page, in source order.
      // Slide text wraps inside its region, so line breaks count as spaces.
      const pages = (await extractText(pdf, { mergePages: false })).text.map((page) => page.replace(/\s+/g, " "));
      expect(pages[0]).toContain("Harbour Lantern Review");
      expect(pages[1]).toContain("The north lantern burned every night of the quarter.");
      expect(pages[2]).toContain("Close the south shutter by hand until the hinges arrive.");

      // The page images are drawn from the PDF, so notes absent from the PDF are absent from them.
      const notes = notesOf("three-slides");
      expect(notes.length).toBe(2);
      const html = readFileSync(join(out, "three-slides.html"), "utf8");
      for (const note of notes) {
        expect(note).not.toBe("");
        expect(pages.join("\n")).not.toContain(note);
        expect(html).not.toContain(note);
      }
    },
    BUILD_TIMEOUT_MS,
  );

  // #66: the PowerPoint file carries each slide's :::notes text in that slide's speaker notes.
  test(
    "each :::notes block is the speaker notes of its own slide in the .pptx; a slide with no notes block has none",
    () => {
      const run = folio("build", fixtureSource("three-slides"));
      expectOnlyPlainTextNotices(run.stderr);
      expect(run.exitCode).toBe(0);
      const notesText = (n: number) => pptxNotes(join(workDir, "three-slides", "three-slides", "three-slides.pptx"), n);
      const [first = "", third = ""] = notesOf("three-slides");
      expect(notesText(1)).toContain(first);
      expect(notesText(2)).not.toContain(first);
      expect(notesText(2)).not.toContain(third);
      expect(notesText(3)).toContain(third);
    },
    BUILD_TIMEOUT_MS,
  );

  /** The notes-data fixture with its data file, built; the speaker notes of its one slide. */
  function notesDataNotes(): string {
    const source = fixtureSource("notes-data");
    copyFileSync(join(fixtures, "notes-data.yaml"), join(workDir, "notes-data", "notes-data.yaml"));
    const run = folio("build", source);
    expect(run.stderr).toBe("");
    expect(run.exitCode).toBe(0);
    return pptxNotes(join(workDir, "notes-data", "notes-data", "notes-data.pptx"), 1);
  }

  // D20: a data reference in speaker notes takes its value, as on a slide.
  test("a :data[key] in a notes block is the key's value in the .pptx speaker notes", () => {
    const notes = notesDataNotes();
    expect(notes).toContain("The keeper lit the lamp on 214 nights.");
    expect(notes).not.toContain(":data[");
  }, BUILD_TIMEOUT_MS);

  test("speaker notes are plain text: emphasis, code and :mark[...] give their words, each paragraph its own line", () => {
    expect(notesDataNotes()).toContain("The keeper lit the lamp on 214 nights.\nThat is up from last season: a record for the north lantern.");
  }, BUILD_TIMEOUT_MS);

  test("a :data[key] in a notes block that the data file lacks fails the build with the file and the line; nothing is written", () => {
    const source = fixtureSource("notes-missing-key");
    copyFileSync(join(fixtures, "notes-data.yaml"), join(workDir, "notes-missing-key", "notes-data.yaml"));
    const run = folio("build", source);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toStartWith(`folio: ${source}:${lineOf("notes-missing-key", ":data[season.days]")}: data key "season.days"`);
    expect(existsSync(join(workDir, "notes-missing-key", "notes-missing-key"))).toBe(false);
  });

  test(
    "#74: a slide with two diagrams builds a .pptx with no pptx-ts warning on stderr, two distinct group names and no shape name used twice",
    () => {
      const source = fixtureSource("two-diagrams");
      const run = folio("build", source);
      expectOnlyPlainTextNotices(run.stderr);
      expect(run.exitCode).toBe(0);

      const pptx = unzipSync(new Uint8Array(readFileSync(join(workDir, "two-diagrams", "two-diagrams", "two-diagrams.pptx"))));
      const slide = strFromU8(pptx["ppt/slides/slide1.xml"]!);
      const groups = [...slide.matchAll(/<p:grpSp>\s*<p:nvGrpSpPr>\s*<p:cNvPr id="\d+" name="([^"]*)"/g)].map(([, name]) => name);
      expect(groups.length).toBe(2);
      expect(new Set(groups).size).toBe(2);
      // PowerPoint's Selection Pane lists every shape of a slide, group children too: each name once.
      const names = [...slide.matchAll(/<p:cNvPr id="\d+" name="([^"]+)"/g)].map(([, name]) => name);
      expect(names.filter((name, i) => names.indexOf(name) !== i)).toEqual([]);
    },
    BUILD_TIMEOUT_MS,
  );

  test("an unknown layout fails with the file, the line and the list of layouts; nothing is written", () => {
    const source = fixtureSource("unknown-layout");
    const run = folio("build", source);
    expect(run.exitCode).toBe(1);
    const line = lineOf("unknown-layout", '::slide{layout="quote"}');
    expect(run.stderr).toBe(`folio: ${source}:${line}: slide 2: unknown layout "quote" (${LAYOUTS})\n`);
    expect(existsSync(join(workDir, "unknown-layout", "unknown-layout"))).toBe(false);
  });

  test(
    "a slide with too much text fails the overflow check, naming the slide, its region and the block; nothing is written",
    () => {
      // Built in the Harbour test style, which design rounds do not change, so the
      // text stays well inside its range. Measured on Harbour (#27): up to 2 body
      // sentences fit, 3 and 4 clip the region, 5 or more pass the slide edge; the
      // fixture has 36.
      const source = fixtureSource("too-much-text");
      const run = folio("build", source, "--style", fixtureStyleDir);
      expect(run.exitCode).toBe(1);
      const slide = lineOf("too-much-text", "::slide{", 2);
      const region = lineOf("too-much-text", ":::body");
      expect(run.stderr).toMatch(
        new RegExp(`^folio: build check "overflow" failed: slide 2 at line ${slide}: paragraph at line ${region + 1} \\(inside region "body" at line ${region}\\) passes the bottom edge of the slide by \\d+\\.\\d mm$`, "m"),
      );
      expect(existsSync(join(workDir, "too-much-text", "too-much-text"))).toBe(false);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a region too full for its box fails the overflow check, naming the slide and the region",
    () => {
      // Built in the Harbour test style, which design rounds do not change, so the
      // text stays well inside its range. Measured on Harbour (#27): up to 4
      // sentences fit, 5 to 9 clip the region, 10 or more pass the slide edge; the
      // fixture has 7.
      const source = fixtureSource("full-region");
      const run = folio("build", source, "--style", fixtureStyleDir);
      expect(run.exitCode).toBe(1);
      const slide = lineOf("full-region", "::slide{");
      const region = lineOf("full-region", ":::statement");
      expect(run.stderr).toMatch(new RegExp(`^folio: build check "overflow" failed: slide 1 at line ${slide}: region "statement" at line ${region} is clipped by \\d+\\.\\d mm$`, "m"));
      expect(existsSync(join(workDir, "full-region", "full-region"))).toBe(false);
    },
    BUILD_TIMEOUT_MS,
  );

  test("text outside a slide, a missing or empty required region, content outside a region and an unknown region each fail on their line", () => {
    const source = fixtureSource("structure-errors");
    const run = folio("build", source);
    expect(run.exitCode).toBe(1);
    const at = (marker: string, nth = 1) => `folio: ${source}:${lineOf("structure-errors", marker, nth)}: `;
    const lines = run.stderr.trimEnd().split("\n");
    expect(lines).toEqual([
      `${at("A line of text before the first slide.")}text outside any slide: a deck holds only slides, and each slide starts with a ::slide{layout="..."} line (${LAYOUTS})`,
      `${at('::slide{layout="cover"}')}slide 1: region "title" of layout "cover" is required and missing: add a :::title block`,
      `${at("A paragraph that sits in no region.")}slide 2: content outside a region: put it in a region block such as :::statement ... ::: (regions of layout "statement": statement, body; speaker notes go in a :::notes block)`,
      `${at(":::statement")}slide 2: region "statement" of layout "statement" is required and empty`,
      `${at(":::quote")}slide 2: layout "statement" has no region "quote" (regions of layout "statement": statement, body; speaker notes go in a :::notes block)`,
    ]);
    expect(existsSync(join(workDir, "structure-errors", "structure-errors"))).toBe(false);
  });

  // #48: a region is closed only by its own closing line (as a named block is,
  // #47). The parser takes the next region, or the end of the file, into an
  // open one, so the error names the open region on its opening line.
  test("a region with no closing line before the next region fails on its opening line as not closed; nothing is written", () => {
    const source = fixtureSource("unclosed-region");
    const run = folio("build", source);
    expect(run.exitCode).toBe(1);
    const line = lineOf("unclosed-region", ":::title");
    expect(run.stderr).toBe(`folio: ${source}:${line}: slide 1: region "title" is not closed: a region ends with its own ::: line\n`);
    expect(existsSync(join(workDir, "unclosed-region", "unclosed-region"))).toBe(false);
  });

  test("a region left open at the end of the file fails on its opening line as not closed; nothing is written", () => {
    const source = fixtureSource("open-at-end");
    const run = folio("build", source);
    expect(run.exitCode).toBe(1);
    const line = lineOf("open-at-end", ":::statement");
    expect(run.stderr).toBe(`folio: ${source}:${line}: slide 2: region "statement" is not closed: a region ends with its own ::: line\n`);
    expect(existsSync(join(workDir, "open-at-end", "open-at-end"))).toBe(false);
  });

  // #57: the parser takes the next slide into an open notes block.
  test("a notes block with no closing line fails on its opening line as not closed; nothing is written", () => {
    const source = fixtureSource("open-notes");
    const run = folio("build", source);
    expect(run.exitCode).toBe(1);
    const line = lineOf("open-notes", ":::notes");
    expect(run.stderr).toBe(`folio: ${source}:${line}: slide 1: the :::notes block is not closed: a notes block ends with its own ::: line\n`);
    expect(existsSync(join(workDir, "open-notes", "open-notes"))).toBe(false);
  });

  test("a second notes block on a slide, a notes block with attributes and one with a [label] each fail on their line; nothing is written", () => {
    const source = fixtureSource("notes-errors");
    const run = folio("build", source);
    expect(run.exitCode).toBe(1);
    const at = (marker: string, nth = 1) => `folio: ${source}:${lineOf("notes-errors", marker, nth)}: `;
    expect(run.stderr.trimEnd().split("\n")).toEqual([
      `${at(":::notes", 2)}slide 1: a second :::notes block: a slide has one`,
      `${at(":::notes{")}slide 2: :::notes takes no attributes (found: tone)`,
      `${at(":::notes[")}slide 3: :::notes takes no [label]`,
    ]);
    expect(existsSync(join(workDir, "notes-errors", "notes-errors"))).toBe(false);
  });

  // #57 fix round 1: the next slide's region has more colons than the open
  // block, so its closing line closes the open block; the open block is still the one named.
  for (const [name, marker, reason] of [
    ["open-notes-next-region4", ":::notes", "the :::notes block is not closed: a notes block ends with its own ::: line"],
    ["open-region-next-region4", ":::statement", 'region "statement" is not closed: a region ends with its own ::: line'],
  ] as const) {
    test(`an open block before a slide whose region has more colons fails on the open block's line only (${name})`, () => {
      const source = fixtureSource(name);
      const run = folio("build", source);
      expect(run.exitCode).toBe(1);
      expect(run.stderr).toBe(`folio: ${source}:${lineOf(name, marker)}: slide 1: ${reason}\n`);
      expect(existsSync(join(workDir, name, name))).toBe(false);
    });
  }

  // #71: the next slide holds no block of its own, so the open block keeps its
  // closing line search going past the next ::slide line and a later colon
  // line closes it. Before the fix the build exited 0 with the next slide gone.
  for (const [name, marker, reason] of [
    ["open-notes-next-slide-plain", ":::notes", "the :::notes block is not closed: a notes block ends with its own ::: line"],
    ["open-region-next-slide-plain", ":::statement", 'region "statement" is not closed: a region ends with its own ::: line'],
  ] as const) {
    test(`an open block that a later colon line closes after the next ::slide line fails on the open block's line only (${name})`, () => {
      const source = fixtureSource(name);
      const run = folio("build", source);
      expect(run.exitCode).toBe(1);
      expect(run.stderr).toBe(`folio: ${source}:${lineOf(name, marker)}: slide 1: ${reason}\n`);
      expect(existsSync(join(workDir, name, name))).toBe(false);
    });
  }

  // #81: a deck takes no cover (D22, D24); that is the one reason, as in a one-pager, not also the cover's field problems.
  test("a cover with an unknown field in a deck region fails only as a cover in a deck", () => {
    const name = "cover-bad-field-in-deck";
    const source = fixtureSource(name);
    const run = folio("build", source);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toBe(`folio: ${source}:${lineOf(name, "```cover")}: component "cover": a cover is for flow documents such as a report; a deck takes no cover\n`);
    expect(existsSync(join(workDir, name, name))).toBe(false);
  });

  // #81: a line of colons in a code block ends the region or notes block around it, as it ends a named block (#57).
  for (const [name, what] of [
    ["colons-in-region-code", 'region "body"'],
    ["colons-in-notes-code", "the :::notes block"],
  ] as const) {
    test(`a line of colons in a code block directly in a region or notes block fails on the code block's line only (${name})`, () => {
      const source = fixtureSource(name);
      const run = folio("build", source);
      expect(run.exitCode).toBe(1);
      const code = lineOf(name, "```text");
      expect(run.stderr).toBe(
        `folio: ${source}:${code}: slide 1: the code block has no closing line before the line of colons on line ${code + 1}, which ends ${what}: a line of colons ends a block inside a code block too, so close the code block first, or open ${what} with more colons than that line\n`,
      );
      expect(existsSync(join(workDir, name, name))).toBe(false);
    });
  }

  // #81 (from #71 review): a ::slide line inside an open block of a closed region or notes block would drop the next slide.
  for (const name of ["slide-in-callout-in-region", "slide-in-callout-in-notes"]) {
    test(`a ::slide line inside a callout of a closed region or notes block fails on the slide line (${name})`, () => {
      const source = fixtureSource(name);
      const run = folio("build", source);
      expect(run.exitCode).toBe(1);
      const callout = lineOf(name, ":::callout");
      expect(run.stderr).toBe(
        `folio: ${source}:${lineOf(name, "::slide", 2)}: slide 1: the ::slide line is inside the callout block on line ${callout}: close that block with its own ::: line before the next slide\n`,
      );
      expect(existsSync(join(workDir, name, name))).toBe(false);
    });
  }

  // #57: the one error is the missing closing line, not an empty region as well.
  test("an open region with no content fails only as not closed", () => {
    const source = fixtureSource("open-empty-region");
    const run = folio("build", source);
    expect(run.exitCode).toBe(1);
    const line = lineOf("open-empty-region", ":::statement");
    expect(run.stderr).toBe(`folio: ${source}:${line}: slide 2: region "statement" is not closed: a region ends with its own ::: line\n`);
  });

  test("a contents block in a deck fails on its line: a deck has no contents list; nothing is written", () => {
    const source = fixtureSource("contents-in-deck");
    const run = folio("build", source);
    expect(run.exitCode).toBe(1);
    const line = lineOf("contents-in-deck", "```contents");
    expect(run.stderr).toBe(`folio: ${source}:${line}: component "contents": a deck has no contents list; a contents list is for flow documents such as a report\n`);
    expect(existsSync(join(workDir, "contents-in-deck", "contents-in-deck"))).toBe(false);
  });
});

/** The text of each paragraph of the slide shape with this name in a built .pptx (a region's shape takes the region's name). */
function pptxShapeParagraphs(path: string, slide: number, name: string): string[] {
  const pptx = unzipSync(new Uint8Array(readFileSync(path)));
  const xml = strFromU8(pptx[`ppt/slides/slide${slide}.xml`]!);
  const shape = [...xml.matchAll(/<p:sp>([\s\S]*?)<\/p:sp>/g)].map(([, sp]) => sp!).find((sp) => sp.includes(`name="${name}"`));
  if (shape === undefined) return [];
  return [...shape.matchAll(/<a:p>([\s\S]*?)<\/a:p>/g)].map(([, p]) => [...p!.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(([, text]) => text).join(""));
}

// #85: the blocks a deck's PowerPoint file holds as plain text (D44, #45: only a
// one-series bar chart is a native chart; a component with no body and no
// plain-text copy of its own prints its field values).
describe("deck plain-text copy", () => {
  test("a chart slide's bar chart with two series is plain text: its takeaway is the slide title and its categories and series values sit under the unit line, with one notice", () => {
    const source = fixtureSource("chart-two-series");
    const run = folio("build", source);
    expect(run.exitCode).toBe(0);
    const line = lineOf("chart-two-series", "```bar-chart");
    expect(run.stderr).toBe(`folio: ${source}:${line}: slide 1: region "chart": the PowerPoint file holds this bar-chart as plain text\n`);
    const pptx = join(workDir, "chart-two-series", "chart-two-series", "chart-two-series.pptx");
    const parts = Object.keys(unzipSync(new Uint8Array(readFileSync(pptx))));
    expect(parts.filter((part) => part.startsWith("ppt/charts/"))).toEqual([]);
    expect(pptxShapeParagraphs(pptx, 1, "chart")).toEqual(["Both years fell at every clinic"]);
    const unit = pptxShapeParagraphs(pptx, 1, "unit");
    for (const word of ["North Bay", "Harbour", "Old Town", "2025: 43 min", "30 min", "25 min", "2026: 22 min", "21 min", "18 min"]) expect(unit).toContain(word);
    expect(unit).not.toContain("Both years fell at every clinic");
  }, BUILD_TIMEOUT_MS);

  test("a code block in a region is plain text: one paragraph per code line, with one notice", () => {
    const source = fixtureSource("code-in-region");
    const run = folio("build", source);
    expect(run.exitCode).toBe(0);
    const line = lineOf("code-in-region", "```text");
    expect(run.stderr).toBe(`folio: ${source}:${line}: slide 1: region "body": the PowerPoint file holds this code block as plain text\n`);
    const pptx = join(workDir, "code-in-region", "code-in-region", "code-in-region.pptx");
    expect(pptxShapeParagraphs(pptx, 1, "body")).toEqual(["fill 1: 21:00", "fill 2: 03:00"]);
  }, BUILD_TIMEOUT_MS);

  // D102: an empty callout is a source error at its line, not a text parity failure.
  test("a callout with an empty body in a deck region fails with the file, the line and its own reason", () => {
    const source = fixtureSource("empty-callout");
    const run = folio("build", source);
    expect(run.exitCode).toBe(1);
    const line = lineOf("empty-callout", ":::callout");
    expect(run.stderr).toBe(`folio: ${source}:${line}: component "callout": the body is empty (write the note or warning between the opening and closing ::: lines)\n`);
  }, BUILD_TIMEOUT_MS);

  // D127: a character no style font holds fails the fonts embedded check at its source line, naming the character.
  test("an emoji in a slide region fails the fonts embedded check with the file, the line and the character; nothing is written", () => {
    const source = fixtureSource("emoji");
    const run = folio("build", source);
    expect(run.exitCode).toBe(1);
    const line = lineOf("emoji", "✅");
    expect(run.stderr).toBe(`folio: build check "fonts embedded" failed: ${source}:${line}: the character "✅" (U+2705) is in no font file of style "Gulf", so Chrome draws it with a host font; remove it or use a style whose fonts hold it\n`);
    expect(existsSync(join(workDir, "emoji", "emoji"))).toBe(false);
  }, BUILD_TIMEOUT_MS);
});
