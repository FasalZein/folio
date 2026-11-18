// folio sample <style> (#38, D33, D71): builds the sample sheet of a style from
// the sources in samples/. T1: the command runs as a subprocess in a fresh
// working folder; the test inspects only its exit code, output and files.
import { afterAll, expect, test } from "bun:test";
import { chmodSync, cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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
  const run = Bun.spawnSync(["bun", cli, "sample", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  return { cwd, exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
}

async function pdfPages(path: string): Promise<string[]> {
  const pdf = await getDocumentProxy(new Uint8Array(readFileSync(path)));
  return (await extractText(pdf, { mergePages: false })).text.map((page) => page.replace(/\s+/g, " "));
}

const pngs = (dir: string) => readdirSync(dir).filter((file) => file.endsWith(".png")).sort();

test("the Gulf sample sheet: two PDFs of 3 pages and 3 slides, six page images, one contact image, beside the sources (D59)", async () => {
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
  const contact = decodePng(join(folder, "contact.png"));
  // Two rows of three pages side by side: wider than it is high, and higher than one row of slides alone.
  expect(contact.width).toBeGreaterThan(contact.height);
  expect(contact.height).toBeGreaterThan(contact.width / 3);
  expect(run.stdout).toContain(join(folder, "contact.png"));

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
  expect(existsSync(join(style, "brand-sample", "contact.png"))).toBe(true);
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
  expect(run.stderr).toContain("folio sample <style name or path>");
});
