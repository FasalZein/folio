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
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
