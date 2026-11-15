// Ticket #50 (D59, T3): the outputs of an earlier build stay whole until the
// new set is complete, and the output folder then holds only what the new
// build wrote.
//
// This test runs at the module seam, not at the command seam (T1), on
// purpose: the build copies the new files into a folder that it makes itself
// beside the output folder, so no source, style or other allowed input can
// make one of those copies fail part way. The test calls replaceOutputFolder,
// the step of writeOutputs that fills and swaps the output folder, with a file
// list whose second page image is missing: a real copy failure after the PDF
// and the first image are copied. The command seam keeps the rebuild tests in
// tests/page-images-checks.test.ts and tests/powerpoint.test.ts.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FolioError } from "../src/errors";
import { replaceOutputFolder } from "../src/outputs";

let workDir: string;
let sourceDir: string;
let stage: string;
let outputDir: string;

// The outputs of the earlier build: three pages, each file with its own bytes.
const OLD: Record<string, string> = {
  "report.pdf": "old pdf",
  "report.html": "old html",
  "report-page-1.png": "old page 1",
  "report-page-2.png": "old page 2",
  "report-page-3.png": "old page 3",
};

beforeEach(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-outputs-"));
  sourceDir = join(workDir, "sources");
  stage = join(workDir, "stage");
  outputDir = join(sourceDir, "report");
  mkdirSync(outputDir, { recursive: true });
  mkdirSync(stage);
  writeFileSync(join(sourceDir, "report.md"), "# Report\n");
  for (const [name, text] of Object.entries(OLD)) writeFileSync(join(outputDir, name), text);
  for (const name of ["report.pdf", "report-page-1.png", "report-page-2.png"]) writeFileSync(join(stage, name), `new ${name}`);
});

afterEach(() => {
  rmSync(workDir, { recursive: true, force: true });
});

/** Every file of a folder with its text, by name. */
function contents(dir: string): Record<string, string> {
  return Object.fromEntries(readdirSync(dir).sort().map((name) => [name, readFileSync(join(dir, name), "utf8")]));
}

test("a copy of the new page images that fails part way leaves every old output as it was, and fails the build", () => {
  const files = [
    { name: "report.pdf", from: join(stage, "report.pdf") },
    { name: "report-page-1.png", from: join(stage, "report-page-1.png") },
    // Not in the stage: this copy fails, after the PDF and page 1 are copied.
    { name: "report-page-2.png", from: join(stage, "missing-page-2.png") },
    { name: "report.html", bytes: "new html" },
  ];
  let error: unknown;
  try {
    replaceOutputFolder(outputDir, files);
  } catch (caught) {
    error = caught;
  }
  expect(contents(outputDir)).toEqual(OLD);
  // A FolioError: the command prints it as a folio: line and exits 1.
  expect(error).toBeInstanceOf(FolioError);
  expect((error as Error).message).toStartWith(`could not write the output folder ${outputDir}: `);
  expect((error as Error).message).toEndWith("; the outputs of the earlier build are unchanged");
  // The half-written new set is not left beside the source.
  expect(readdirSync(sourceDir).sort()).toEqual(["report", "report.md"]);
});

test("a complete new set replaces the output folder, which then holds only the new files", () => {
  replaceOutputFolder(outputDir, [
    { name: "report.pdf", from: join(stage, "report.pdf") },
    { name: "report-page-1.png", from: join(stage, "report-page-1.png") },
    { name: "report.html", bytes: "new html" },
  ]);
  expect(contents(outputDir)).toEqual({
    "report-page-1.png": "new report-page-1.png",
    "report.html": "new html",
    "report.pdf": "new report.pdf",
  });
  expect(readdirSync(sourceDir).sort()).toEqual(["report", "report.md"]);
});

test("a build after one that stopped while it wrote its new folder replaces the old outputs and leaves no work folder", () => {
  // Stopped before the swap: the old output folder is whole and the new folder is half-written.
  const unfinished = join(sourceDir, ".report.folio-new");
  mkdirSync(unfinished);
  writeFileSync(join(unfinished, "report-page-8.png"), "half-written page 8");

  replaceOutputFolder(outputDir, [{ name: "report.pdf", from: join(stage, "report.pdf") }]);
  expect(contents(outputDir)).toEqual({ "report.pdf": "new report.pdf" });
  expect(readdirSync(sourceDir).sort()).toEqual(["report", "report.md"]);
});

test("a build after one that stopped after its swap, before it removed the old folder, holds only its own files", () => {
  // Stopped after the second rename: the stopped build's outputs are in place and the old folder is still aside.
  const aside = join(sourceDir, ".report.folio-old");
  mkdirSync(aside);
  writeFileSync(join(aside, "report-page-9.png"), "old page 9");

  replaceOutputFolder(outputDir, [{ name: "report.pdf", from: join(stage, "report.pdf") }]);
  expect(contents(outputDir)).toEqual({ "report.pdf": "new report.pdf" });
  expect(readdirSync(sourceDir).sort()).toEqual(["report", "report.md"]);
});

test("an old folder that cannot be removed after the swap leaves the new outputs in place, and the next build removes it", () => {
  // A folder of the old outputs that the user made read-only: its file cannot be removed.
  const locked = join(outputDir, "locked");
  mkdirSync(locked);
  writeFileSync(join(locked, "kept.txt"), "kept");
  chmodSync(locked, 0o555);
  const aside = join(sourceDir, ".report.folio-old");
  try {
    replaceOutputFolder(outputDir, [{ name: "report.pdf", from: join(stage, "report.pdf") }]);
    expect(contents(outputDir)).toEqual({ "report.pdf": "new report.pdf" });
    expect(existsSync(aside)).toBe(true);
  } finally {
    chmodSync(join(aside, "locked"), 0o755);
  }
  replaceOutputFolder(outputDir, [{ name: "report.pdf", from: join(stage, "report.pdf") }]);
  expect(readdirSync(sourceDir).sort()).toEqual(["report", "report.md"]);
});

test("an old folder left aside that cannot be removed fails the build with a folio error and leaves the outputs as they were", () => {
  // A stopped build left the old folder aside, and the user made a folder in it read-only.
  const aside = join(sourceDir, ".report.folio-old");
  const locked = join(aside, "locked");
  mkdirSync(locked, { recursive: true });
  writeFileSync(join(locked, "kept.txt"), "kept");
  chmodSync(locked, 0o555);
  let error: unknown;
  try {
    replaceOutputFolder(outputDir, [{ name: "report.pdf", from: join(stage, "report.pdf") }]);
  } catch (caught) {
    error = caught;
  } finally {
    chmodSync(locked, 0o755);
  }
  expect(error).toBeInstanceOf(FolioError);
  expect((error as Error).message).toEndWith("; the outputs of the earlier build are unchanged");
  expect(contents(outputDir)).toEqual(OLD);
});

test("a first build, with no output folder yet, makes the output folder with only the new files", () => {
  rmSync(outputDir, { recursive: true });
  replaceOutputFolder(outputDir, [{ name: "report.pdf", from: join(stage, "report.pdf") }]);
  expect(contents(outputDir)).toEqual({ "report.pdf": "new report.pdf" });
  expect(readdirSync(sourceDir).sort()).toEqual(["report", "report.md"]);
});

test("a file at the output folder name is refused and left as it was, with no work folder made", () => {
  rmSync(outputDir, { recursive: true });
  writeFileSync(outputDir, "a file the user made");
  let error: unknown;
  try {
    replaceOutputFolder(outputDir, [{ name: "report.pdf", from: join(stage, "report.pdf") }]);
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeInstanceOf(FolioError);
  expect((error as Error).message).toBe(`could not write the output folder ${outputDir}: it is a file or a link, not a folder; move it or rename the source`);
  expect(readFileSync(outputDir, "utf8")).toBe("a file the user made");
  expect(readdirSync(sourceDir).sort()).toEqual(["report", "report.md"]);
});

test("a failed build after one that stopped during the swap puts the old outputs back in the output folder", () => {
  // Stopped after the old output folder was moved aside, before the new one moved in.
  const aside = join(sourceDir, ".report.folio-old");
  rmSync(outputDir, { recursive: true });
  mkdirSync(aside);
  writeFileSync(join(aside, "report.pdf"), "old pdf");
  expect(() => replaceOutputFolder(outputDir, [{ name: "report.pdf", from: join(stage, "missing.pdf") }])).toThrow(FolioError);
  expect(contents(outputDir)).toEqual({ "report.pdf": "old pdf" });
  expect(readdirSync(sourceDir).sort()).toEqual(["report", "report.md"]);
});

test("a build after one that stopped during the swap holds only its own files and leaves no work folder of the stopped build", () => {
  // A build stopped after it moved the old output folder aside and before it
  // moved the new one in: no output folder, and both work folders are left.
  const aside = join(sourceDir, ".report.folio-old");
  const unfinished = join(sourceDir, ".report.folio-new");
  rmSync(outputDir, { recursive: true });
  mkdirSync(aside);
  writeFileSync(join(aside, "report-page-9.png"), "old page 9");
  mkdirSync(unfinished);
  writeFileSync(join(unfinished, "report-page-8.png"), "half-written page 8");

  replaceOutputFolder(outputDir, [{ name: "report.pdf", from: join(stage, "report.pdf") }]);
  expect(contents(outputDir)).toEqual({ "report.pdf": "new report.pdf" });
  expect(existsSync(aside)).toBe(false);
  expect(existsSync(unfinished)).toBe(false);
});
