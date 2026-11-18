// T1: the command is the test seam. These tests run `folio build` as a
// subprocess and inspect the outputs: the page images beside the PDF (#8), and
// the build checks that fail a build (T3: page size, fonts embedded).
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { getDocumentProxy } from "unpdf";
import { checkPdf } from "../src/build-checks";
import { builtDocumentType } from "../src/document-types";
import { loadStyle } from "../src/style";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures");
const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load

// The ticket's image resolution: 150 dots per inch. ISO 216 A4 is 210 x 297 mm,
// so a page image is 1240 x 1754 pixels, give or take Chrome's rounding of the page box.
const DPI = 150;
const A4_PX = { width: (210 / 25.4) * DPI, height: (297 / 25.4) * DPI };
const PX_TOLERANCE = 2;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// OpenType OS/2 table: fsType is the uint16 at byte 8; 0x0002 is "restricted licence embedding".
const FS_TYPE_OFFSET = 8;
const FS_TYPE_RESTRICTED = 0x0002;

let workDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-checks-"));
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

function folio(...args: string[]) {
  const run = Bun.spawnSync(["bun", cli, ...args], { stdout: "pipe", stderr: "pipe" });
  return { exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
}

/** Copies a fixture into a folder of the work folder and returns the copy's path. */
function copyFixture(fixture: string, folder: string, name = fixture.split("/").pop() ?? fixture): string {
  const dir = join(workDir, folder);
  mkdirSync(dir, { recursive: true });
  const source = join(dir, name);
  copyFileSync(join(fixtures, fixture), source);
  return source;
}

async function pdfPageCount(pdfPath: string): Promise<number> {
  const pdf = await getDocumentProxy(new Uint8Array(readFileSync(pdfPath)));
  return pdf.numPages;
}

/** The width and height in the IHDR chunk of a PNG file (PNG spec: bytes 16 to 23). */
function pngSize(path: string): { width: number; height: number } {
  const data = readFileSync(path);
  expect(data.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
}

/** Sets the OS/2 fsType of a TrueType font file in place. */
function setFsType(fontPath: string, fsType: number): void {
  const data = readFileSync(fontPath);
  const tableCount = data.readUInt16BE(4);
  for (let i = 0; i < tableCount; i++) {
    const record = 12 + 16 * i;
    if (data.toString("latin1", record, record + 4) === "OS/2") {
      data.writeUInt16BE(fsType, data.readUInt32BE(record + 8) + FS_TYPE_OFFSET);
      writeFileSync(fontPath, data);
      return;
    }
  }
  throw new Error(`no OS/2 table in ${fontPath}`);
}

describe("page images", () => {
  test(
    "a build writes one PNG per PDF page, named in page order, and a clean report passes both build checks",
    async () => {
      const source = copyFixture("report/report.md", "images");
      const run = folio("build", source);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);

      const outputDir = join(workDir, "images", "report");
      const pages = await pdfPageCount(join(outputDir, "report.pdf"));
      expect(pages).toBeGreaterThan(2);
      const images = readdirSync(outputDir).filter((file) => file.endsWith(".png")).sort();
      // The fixture has fewer than ten pages, so the page numbers need no padding.
      expect(images).toEqual(Array.from({ length: pages }, (_, i) => `report-page-${i + 1}.png`));

      const contents = new Set<string>();
      for (const image of images) {
        const { width, height } = pngSize(join(outputDir, image));
        expect(Math.abs(width - A4_PX.width)).toBeLessThanOrEqual(PX_TOLERANCE);
        expect(Math.abs(height - A4_PX.height)).toBeLessThanOrEqual(PX_TOLERANCE);
        contents.add(readFileSync(join(outputDir, image)).toString("base64"));
      }
      // Every page image shows a different page.
      expect(contents.size).toBe(pages);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a rebuild removes page images of the earlier build",
    () => {
      const source = copyFixture("report/report.md", "rebuild");
      expect(folio("build", source).exitCode).toBe(0);
      const stale = join(workDir, "rebuild", "report", "report-page-9.png");
      writeFileSync(stale, "");
      expect(folio("build", source).exitCode).toBe(0);
      expect(existsSync(stale)).toBe(false);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a rebuild with fewer pages than before leaves no image of the old extra pages",
    async () => {
      const source = copyFixture("report/report.md", "fewer");
      expect(folio("build", source).exitCode).toBe(0);
      const outputDir = join(workDir, "fewer", "report");
      expect(await pdfPageCount(join(outputDir, "report.pdf"))).toBeGreaterThan(1);

      // The same source, cut to one short section: one page.
      const front = readFileSync(source, "utf8").split("\n---\n")[0];
      writeFileSync(source, `${front}\n---\n\n# One page\n\nA short report.\n`);
      const run = folio("build", source);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      expect(await pdfPageCount(join(outputDir, "report.pdf"))).toBe(1);
      expect(readdirSync(outputDir).filter((file) => file.endsWith(".png"))).toEqual(["report-page-1.png"]);
    },
    BUILD_TIMEOUT_MS,
  );
});

// Ticket #50 review P1: the build replaces the output folder whole, so it must
// never take a file or a link at that name for an old output folder.
describe("a path at the output folder name that is not a folder", () => {
  const REFUSED = /^folio: could not write the output folder .+: it is a file or a link, not a folder; move it or rename the source\n$/;

  test(
    "a source with no file name extension is its own output folder name: the build fails and the source stays",
    () => {
      const source = copyFixture("report/report.md", "no-extension", "report");
      const text = readFileSync(source, "utf8");
      const run = folio("build", source);
      expect(run.stderr).toMatch(REFUSED);
      expect(run.exitCode).toBe(1);
      expect(readFileSync(source, "utf8")).toBe(text);
      expect(readdirSync(join(workDir, "no-extension"))).toEqual(["report"]);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a file beside the source with the output folder name fails the build and stays as it was",
    () => {
      const source = copyFixture("report/report.md", "file-named-like-output");
      const file = join(workDir, "file-named-like-output", "report");
      writeFileSync(file, "my notes");
      const run = folio("build", source);
      expect(run.stderr).toMatch(REFUSED);
      expect(run.exitCode).toBe(1);
      expect(readFileSync(file, "utf8")).toBe("my notes");
      expect(readdirSync(join(workDir, "file-named-like-output")).sort()).toEqual(["report", "report.md"]);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "an output folder that is a link fails the build; the link and the folder it names stay as they were",
    () => {
      const source = copyFixture("report/report.md", "linked-output");
      const target = join(workDir, "linked-output", "elsewhere");
      mkdirSync(target);
      writeFileSync(join(target, "mine.txt"), "mine");
      const link = join(workDir, "linked-output", "report");
      symlinkSync(target, link);
      const run = folio("build", source);
      expect(run.stderr).toMatch(REFUSED);
      expect(run.exitCode).toBe(1);
      expect(lstatSync(link).isSymbolicLink()).toBe(true);
      expect(readlinkSync(link)).toBe(target);
      expect(readdirSync(target)).toEqual(["mine.txt"]);
      expect(readdirSync(join(workDir, "linked-output")).sort()).toEqual(["elsewhere", "report", "report.md"]);
    },
    BUILD_TIMEOUT_MS,
  );
});

describe("build checks", () => {
  test(
    "a style font whose embedding flag forbids embedding fails the fonts embedded check; the failed build writes nothing",
    () => {
      // The fixture names ../styles/harbour. The restricted font is a copy, made here.
      cpSync(join(fixtures, "styles", "harbour"), join(workDir, "styles", "harbour"), { recursive: true });
      const earlier = copyFixture("report/harbour-style.md", "sources");
      const clean = folio("build", earlier);
      // The clean TrueType font passes both checks.
      expect(clean.stderr).toBe("");
      expect(clean.exitCode).toBe(0);
      const earlierPdf = join(workDir, "sources", "harbour-style", "harbour-style.pdf");
      const earlierTime = statSync(earlierPdf).mtimeMs;

      setFsType(join(workDir, "styles", "harbour", "fonts", "SpaceMono-Regular.ttf"), FS_TYPE_RESTRICTED);
      const fresh = copyFixture("report/harbour-style.md", "sources", "fresh.md");
      const run = folio("build", fresh);
      expect(run.exitCode).toBe(1);
      expect(run.stderr).toContain('folio: build check "fonts embedded" failed: font "SpaceMono-Regular"');
      expect(run.stderr).toContain("SpaceMono-Regular.ttf may not be embedded");
      expect(existsSync(join(workDir, "sources", "fresh"))).toBe(false);

      // A failed rebuild leaves the outputs of the earlier build as they were.
      expect(folio("build", earlier).exitCode).toBe(1);
      expect(statSync(earlierPdf).mtimeMs).toBe(earlierTime);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a character that no style font has makes Chrome use a host font, which fails the fonts embedded check at its source line, naming the character",
    () => {
      const source = copyFixture("build-checks/missing-glyph.md", "glyph");
      const run = folio("build", source);
      expect(run.exitCode).toBe(1);
      // D127: the problem names the source line and the character, not only the host font.
      const lines = readFileSync(source, "utf8").split("\n");
      const lineOf = (character: string) => lines.findIndex((line) => line.includes(character)) + 1;
      const note = 'is in no font file of style "Gulf", so Chrome draws it with a host font; remove it or use a style whose fonts hold it';
      expect(run.stderr).toBe(
        [`folio: build check "fonts embedded" failed: ${source}:${lineOf("☃")}: the character "☃" (U+2603) ${note}`, `folio: build check "fonts embedded" failed: ${source}:${lineOf("✅")}: the character "✅" (U+2705) ${note}`, ""].join("\n"),
      );
      expect(existsSync(join(workDir, "glyph", "missing-glyph"))).toBe(false);
    },
    BUILD_TIMEOUT_MS,
  );

  // No allowed input gives a wrong page size: the document type sets it and a
  // style cannot carry CSS. This test proves the check at its own seam with a
  // real US Letter PDF from the same Chrome.
  test(
    "a PDF with a page size other than the document type's fails the page size check",
    async () => {
      const browser = await chromium.launch();
      let pdf: Buffer;
      try {
        const page = await browser.newPage();
        await page.setContent("<!doctype html><html><body></body></html>");
        pdf = await page.pdf({ format: "Letter" });
      } finally {
        await browser.close();
      }
      const report = builtDocumentType("report");
      if (report === undefined) throw new Error("report is a built document type");
      // US Letter is 8.5 x 11 in: 612 x 792 pt.
      await expect(checkPdf(new Uint8Array(pdf), report, loadStyle("gulf"), { model: "flow", pages: [] }, [], { file: "made.md", text: "" })).rejects.toThrow(/^build check "page size" failed: page 1 is 61\d\.\d\d x 79\d\.\d\d pt, expected A4 portrait \(595\.28 x 841\.89 pt\) for document type report$/);
    },
    BUILD_TIMEOUT_MS,
  );
});
