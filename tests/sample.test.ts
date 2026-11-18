// folio sample <style> (#38, D33, D71): builds the sample sheet of a style from
// the sources in samples/. D120 (#112): it takes a kit too, and writes one
// contact image of the pages and one of the slides. T1: the command runs as a subprocess in a fresh
// working folder; the test inspects only its exit code, output and files.
import { afterAll, expect, test } from "bun:test";
import { chmodSync, cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { extractText, getDocumentProxy } from "unpdf";
import { decodePng } from "./reference-image";

const repoRoot = join(import.meta.dir, "..");
const cli = join(repoRoot, "src", "cli.ts");
const workDirs: string[] = [];

afterAll(() => {
  for (const dir of workDirs) rmSync(dir, { recursive: true, force: true });
});

function sample(...args: string[]) {
  return sampleIn(freshDir(), ...args);
}

function freshDir(): string {
  // realpath: the command sees its working folder with links resolved (/var is /private/var on macOS).
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), "folio-sample-")));
  workDirs.push(cwd);
  return cwd;
}

/** Runs folio sample in a working folder that the test has prepared. */
function sampleIn(cwd: string, ...args: string[]) {
  return folioIn(cwd, undefined, "sample", ...args);
}

/** Runs folio in cwd; with home set, under that HOME, so the kit register is a test one. */
function folioIn(cwd: string, home: string | undefined, ...args: string[]) {
  // AGENTS.md: with a temp HOME, Playwright needs the browser folder of the real home.
  const env = home === undefined ? process.env : { ...process.env, HOME: home, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(homedir(), "Library", "Caches", "ms-playwright") };
  const run = Bun.spawnSync(["bun", cli, ...args], { cwd, env, stdout: "pipe", stderr: "pipe" });
  return { cwd, exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
}

async function pdfPages(path: string): Promise<string[]> {
  const pdf = await getDocumentProxy(new Uint8Array(readFileSync(path)));
  return (await extractText(pdf, { mergePages: false })).text.map((page) => page.replace(/\s+/g, " "));
}

const pngs = (dir: string) => readdirSync(dir).filter((file) => file.endsWith(".png")).sort();

test("the Gulf sample sheet: two PDFs of 3 pages and 3 slides, six page images, a contact image of the pages and one of the slides, beside the sources (D59)", async () => {
  const run = sample("gulf");
  expect(run.stderr.split("\n").filter((line) => line !== "" && !line.includes("as plain text"))).toEqual([]);
  expect(run.exitCode).toBe(0);
  const folder = join(run.cwd, "gulf-sample");
  // D59: each output folder sits beside its source and is named after it.
  for (const source of ["sheet.md", "deck.md"]) expect(existsSync(join(folder, source))).toBe(true);
  const sheet = await pdfPages(join(folder, "sheet", "sheet.pdf"));
  const deck = await pdfPages(join(folder, "deck", "deck.pdf"));
  expect(sheet).toHaveLength(3);
  expect(deck).toHaveLength(3);
  expect(pngs(join(folder, "sheet"))).toEqual(["sheet-page-1.png", "sheet-page-2.png", "sheet-page-3.png"]);
  expect(pngs(join(folder, "deck"))).toEqual(["deck-page-1.png", "deck-page-2.png", "deck-page-3.png"]);
  // D120: three A4 pages side by side are more than a third as high as they are wide (each page is 1.41 times
  // as high as wide); three 16:9 slides side by side are less than a third (each slide is 0.56 times as high as wide).
  const pagesContact = decodePng(join(folder, "contact-pages.png"));
  const slidesContact = decodePng(join(folder, "contact-slides.png"));
  expect(pagesContact.width).toBeGreaterThan(pagesContact.height);
  expect(pagesContact.height).toBeGreaterThan(pagesContact.width / 3);
  expect(slidesContact.height).toBeLessThan(slidesContact.width / 3);
  expect(existsSync(join(folder, "contact.png"))).toBe(false);
  for (const name of ["contact-pages.png", "contact-slides.png"]) expect(run.stdout).toContain(join(folder, name));

  // D71: the five items, each on its page. The decision tree and the ranked bar
  // list and nested arcs on the document; the timeline and the bar chart on the deck.
  const [cover, textPage, statsPage] = sheet as [string, string, string];
  expect(cover).toContain("Shorter waits at every clinic");
  for (const node of ["Walk-in visit", "Chest pain, breathing trouble or bleeding?", "Doctor now", "Telehealth call within 2 hours"]) expect(textPage).toContain(node);
  for (const row of ["Visits by reason", "48,200", "visits in total", "Chronic care", "14,900", "Other", "3,600"]) expect(statsPage).toContain(row);
  for (const arc of ["Vaccination", "86%", "Follow-up calls", "41%", "Follow-up calls are furthest behind, with six weeks left."]) expect(statsPage).toContain(arc);
  const [tiles, chart, timeline] = deck as [string, string, string];
  expect(tiles).toContain("Six clinics, one shorter wait");
  for (const bar of ["North Bay cut its wait the most: 43 to 22 minutes", "North Bay", "21 min", "East Quay", "3 min"]) expect(chart).toContain(bar);
  for (const phase of ["Hire 12 nurses", "Evening slots at North Bay", "Board review", "Q1", "Q4"]) expect(timeline).toContain(phase);
}, 300_000); // a hang guard

// The Harbour fixture style is a test style, not a designed one: its sample sheet
// overflows and fails contrast today (close-38), and its nested arcs names run
// under the rings (#86: its mono names are wider than the column its 56 px
// space-8 rings leave). The test pins that outcome, so a build check that stops
// running, or a failure that is not a build check, turns it red.
test("the test fixture style fails with exit 1, only on the overflow, contrast and diagram fit build checks", () => {
  const run = sample(join(repoRoot, "tests", "fixtures", "styles", "harbour"));
  expect(run.exitCode).toBe(1);
  const problems = run.stderr.split("\n").filter((line) => line !== "" && !line.includes("as plain text"));
  for (const line of problems) expect(line).toMatch(/^folio: build check "[a-z -]+" failed: /);
  const checks = new Set(problems.map((line) => /^folio: build check "([a-z -]+)"/.exec(line)?.[1]));
  expect([...checks].sort()).toEqual(["contrast", "diagram fit", "overflow"]);
}, 300_000); // a hang guard

test("an unknown style fails with a clear error and writes nothing", () => {
  const run = sample("no-such-style");
  expect(run.exitCode).toBe(1);
  expect(run.stderr).toBe("folio: style not found: no-such-style\n");
  expect(readdirSync(run.cwd)).toEqual([]);
});

// #69: bad input fails with a located folio: line, not a broken file or a stack trace.
const errorLines = (stderr: string) => stderr.split("\n").filter((line) => line !== "" && !line.includes("as plain text"));

test("a style path that holds $& builds the sample (the front matter style line is written as given)", () => {
  const cwd = freshDir();
  cpSync(join(repoRoot, "styles", "gulf"), join(cwd, "my$&style"), { recursive: true });
  const run = sampleIn(cwd, "./my$&style");
  expect(errorLines(run.stderr)).toEqual([]);
  expect(run.exitCode).toBe(0);
  expect(existsSync(join(cwd, "my$&style-sample", "sheet", "sheet.pdf"))).toBe(true);
  expect(existsSync(join(cwd, "my$&style-sample", "deck", "deck.pdf"))).toBe(true);
}, 300_000); // a hang guard

test("folio sample ./ inside a style folder names the sample folder after the style folder, not .-sample", () => {
  const style = join(freshDir(), "brand");
  cpSync(join(repoRoot, "styles", "gulf"), style, { recursive: true });
  const run = sampleIn(style, "./");
  expect(errorLines(run.stderr)).toEqual([]);
  expect(run.exitCode).toBe(0);
  expect(existsSync(join(style, ".-sample"))).toBe(false);
  expect(existsSync(join(style, "brand-sample", "contact-pages.png"))).toBe(true);
}, 300_000); // a hang guard

/** One folio: line that names the sample folder and says why it could not be written. */
function expectSampleFolderError(stderr: string, folder: string) {
  const lines = errorLines(stderr);
  expect(lines).toHaveLength(1);
  expect(lines[0]).toStartWith(`folio: could not write the sample folder ${folder}: `);
}

test("a read-only working folder fails with one folio: line that names the sample folder", () => {
  const cwd = freshDir();
  chmodSync(cwd, 0o555);
  try {
    const run = sampleIn(cwd, "gulf");
    expect(run.exitCode).toBe(1);
    expectSampleFolderError(run.stderr, join(cwd, "gulf-sample"));
    expect(readdirSync(cwd)).toEqual([]);
  } finally {
    chmodSync(cwd, 0o755);
  }
});

test("a file at the sample folder name fails with one folio: line and stays as it was", () => {
  const cwd = freshDir();
  writeFileSync(join(cwd, "gulf-sample"), "not a folder\n");
  const run = sampleIn(cwd, "gulf");
  expect(run.exitCode).toBe(1);
  expectSampleFolderError(run.stderr, join(cwd, "gulf-sample"));
  expect(readFileSync(join(cwd, "gulf-sample"), "utf8")).toBe("not a folder\n");
});

test("the usage text shows the sample command", () => {
  const run = sample();
  expect(run.exitCode).toBe(2);
  expect(run.stderr).toContain("folio sample [<style name or path>] [--kit <kit name or path>]");
});

test("--kit is taken only by folio sample", () => {
  const run = folioIn(freshDir(), undefined, "describe", "--kit", "larkspur");
  expect(run.exitCode).toBe(2);
});

test("a second run replaces the sample output: the same files, and a stale page image is gone", () => {
  const cwd = freshDir();
  const first = sampleIn(cwd, "gulf");
  expect(first.exitCode).toBe(0);
  const folder = join(cwd, "gulf-sample");
  const files = (dir: string) => readdirSync(dir, { recursive: true }).map(String).sort();
  const before = files(folder);
  writeFileSync(join(folder, "sheet", "sheet-page-9.png"), "stale");
  const second = sampleIn(cwd, "gulf");
  expect(errorLines(second.stderr)).toEqual([]);
  expect(second.exitCode).toBe(0);
  expect(files(folder)).toEqual(before);
  expect(second.stdout).toBe(first.stdout);
}, 300_000); // a hang guard

// D120: kit samples. The invented kit's fixture is tests/fixtures/kits/larkspur. Its Space Mono type and
// its colours do not fit Gulf's sample (the test below pins that), so the passing kit is a copy that sets
// only paper, ink and accent. A temp HOME holds the kit register (D117).
const LARKSPUR = join(repoRoot, "tests", "fixtures", "kits", "larkspur");
/** The kit's paper colour, from its kit.json; Gulf's paper is #f3f4f5. */
const KIT_PAPER = "#f7f1e6";

function colourKit(): string {
  const kit = join(freshDir(), "lark");
  cpSync(LARKSPUR, kit, { recursive: true });
  const data = JSON.parse(readFileSync(join(kit, "kit.json"), "utf8"));
  const { paper, ink, accent } = data.colours;
  writeFileSync(join(kit, "kit.json"), JSON.stringify({ name: data.name, style: data.style, colours: { paper, ink, accent }, logos: data.logos }));
  return kit;
}

/** The kit's paper shows at the top left corner of a text page and of a chart slide. */
function expectKitPaper(folder: string) {
  for (const image of [join(folder, "sheet", "sheet-page-2.png"), join(folder, "deck", "deck-page-2.png")]) {
    expect(decodePng(image).rgb(0, 0)).toBe(KIT_PAPER);
  }
  for (const name of ["contact-pages.png", "contact-slides.png"]) expect(existsSync(join(folder, name))).toBe(true);
}

test("folio sample --kit <register name> builds in the kit's default style with the kit's values", () => {
  const home = freshDir();
  const kit = colourKit();
  expect(folioIn(home, home, "kit", "add", "lark", kit).exitCode).toBe(0);
  const run = folioIn(freshDir(), home, "sample", "--kit", "lark");
  expect(errorLines(run.stderr)).toEqual([]);
  expect(run.exitCode).toBe(0);
  const folder = join(run.cwd, "lark-sample");
  expect(readFileSync(join(folder, "sheet.md"), "utf8")).toContain('\nkit: "lark"\n');
  expectKitPaper(folder);
}, 300_000); // a hang guard

test("folio sample gulf --kit <path> builds Gulf with the kit's values", () => {
  const kit = colourKit();
  const run = folioIn(freshDir(), freshDir(), "sample", "gulf", "--kit", kit);
  expect(errorLines(run.stderr)).toEqual([]);
  expect(run.exitCode).toBe(0);
  const folder = join(run.cwd, "gulf-lark-sample");
  expect(readFileSync(join(folder, "deck.md"), "utf8")).toContain(`\nstyle: "gulf"\nkit: ${JSON.stringify(kit)}\n`);
  expectKitPaper(folder);
}, 300_000); // a hang guard

test("the full invented kit on Gulf fails only on build checks, and the contrast check names the kit", () => {
  const run = folioIn(freshDir(), freshDir(), "sample", "--kit", LARKSPUR);
  expect(run.exitCode).toBe(1);
  const problems = errorLines(run.stderr);
  for (const line of problems) expect(line).toMatch(/^folio: build check "[a-z -]+" failed: /);
  expect(problems.some((line) => line.includes('from kit "Larkspur"'))).toBe(true);
}, 300_000); // a hang guard

test("an unknown kit fails with a clear error and writes nothing", () => {
  const home = freshDir();
  const byName = folioIn(freshDir(), home, "sample", "--kit", "no-such-kit");
  expect(byName.exitCode).toBe(1);
  expect(byName.stderr).toBe('folio: kit "no-such-kit" is not in the kit register; add it with: folio kit add no-such-kit <kit folder> (or give a path, such as ./no-such-kit)\n');
  expect(readdirSync(byName.cwd)).toEqual([]);
  const byPath = folioIn(freshDir(), home, "sample", "gulf", "--kit", "./no-such-kit");
  expect(byPath.exitCode).toBe(1);
  expect(byPath.stderr).toBe(`folio: kit folder not found: ${join(byPath.cwd, "no-such-kit")}\n`);
  expect(readdirSync(byPath.cwd)).toEqual([]);
});

test("a kit with no default style and no style named fails and writes nothing", () => {
  const kit = colourKit();
  const data = JSON.parse(readFileSync(join(kit, "kit.json"), "utf8"));
  delete data.style;
  writeFileSync(join(kit, "kit.json"), JSON.stringify(data));
  const run = folioIn(freshDir(), freshDir(), "sample", "--kit", kit);
  expect(run.exitCode).toBe(1);
  expect(run.stderr).toBe(`folio: kit "Larkspur" names no default style; name one: folio sample <style> --kit ${kit}\n`);
  expect(readdirSync(run.cwd)).toEqual([]);
});
