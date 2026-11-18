// T1: the command is the test seam. These tests run `folio build` on
// one-pager sources (D5, D22: one fixed A4 page) and inspect the PDF, stderr,
// the exit code and the output folder. The late font test is the one
// exception: see its comment.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { extractText, getDocumentProxy } from "unpdf";
import { checkPdf } from "../src/build-checks";
import { builtDocumentType } from "../src/document-types";
import { measureFixedPages } from "../src/fixed-pages";
import { loadStyle } from "../src/style";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures");
const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load
// ISO 216 A4 is 210 x 297 mm: 595.28 x 841.89 pt. Chrome rounds the page box.
const A4_PT = { width: (210 / 25.4) * 72, height: (297 / 25.4) * 72 };
const PT_TOLERANCE = 1;

let workDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-one-pager-"));
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

function folio(...args: string[]) {
  const run = Bun.spawnSync(["bun", cli, ...args], { stdout: "pipe", stderr: "pipe" });
  return { exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
}

/** Copies a one-pager fixture into the work folder and returns the copy's path. */
function fixtureSource(name: string): string {
  const dir = join(workDir, name);
  mkdirSync(dir, { recursive: true });
  const source = join(dir, `${name}.md`);
  copyFileSync(join(fixtures, "one-pager", `${name}.md`), source);
  return source;
}

/** The 1-based line of the fixture that holds the marker text. */
function lineOf(name: string, marker: string): number {
  const lines = readFileSync(join(fixtures, "one-pager", `${name}.md`), "utf8").split("\n");
  const index = lines.findIndex((line) => line.includes(marker));
  if (index < 0) throw new Error(`marker not in fixture ${name}: ${marker}`);
  return index + 1;
}

describe("one-pager", () => {
  test(
    "a one-pager that fits builds to exactly one A4 page with its content",
    async () => {
      const source = fixtureSource("fits");
      const run = folio("build", source);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);

      const pdfPath = join(workDir, "fits", "fits", "fits.pdf");
      const pdf = await getDocumentProxy(new Uint8Array(readFileSync(pdfPath)));
      expect(pdf.numPages).toBe(1);
      const page = await pdf.getPage(1);
      const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = page.view;
      expect(Math.abs(x1 - x0 - A4_PT.width)).toBeLessThanOrEqual(PT_TOLERANCE);
      expect(Math.abs(y1 - y0 - A4_PT.height)).toBeLessThanOrEqual(PT_TOLERANCE);
      const { text } = await extractText(pdf, { mergePages: true });
      // The first and the last content of the fixture are on the page.
      expect(text).toContain("Harbour Lantern Brief");
      expect(text).toContain("Refill the oil on supply days.");
      expect(existsSync(join(workDir, "fits", "fits", "fits-page-1.png"))).toBe(true);
      expect(existsSync(join(workDir, "fits", "fits", "fits-page-2.png"))).toBe(false);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a paragraph that passes the bottom margin fails the overflow and page count checks, named by its line; the failed build writes nothing",
    () => {
      const source = fixtureSource("long-paragraph");
      const run = folio("build", source);
      expect(run.exitCode).toBe(1);
      const line = lineOf("long-paragraph", "Keeper note begins here.");
      expect(run.stderr).toMatch(new RegExp(`^folio: build check "overflow" failed: page 1: paragraph at line ${line} passes the bottom margin by \\d+\\.\\d mm$`, "m"));
      expect(run.stderr).toMatch(/^folio: build check "page count" failed: the PDF has \d+ pages, expected exactly 1 for document type one-pager/m);
      expect(existsSync(join(workDir, "long-paragraph", "long-paragraph"))).toBe(false);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a component that passes the bottom margin is named by its component name and line",
    () => {
      const source = fixtureSource("long-stat-row");
      const run = folio("build", source);
      expect(run.exitCode).toBe(1);
      const line = lineOf("long-stat-row", "```stat-row");
      expect(run.stderr).toMatch(new RegExp(`^folio: build check "overflow" failed: page 1: component "stat-row" at line ${line} passes the bottom margin by \\d+\\.\\d mm$`, "m"));
      expect(existsSync(join(workDir, "long-stat-row", "long-stat-row"))).toBe(false);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a one-pager with more stat row tiles than fit fails the overflow check and names a stat row",
    () => {
      const source = fixtureSource("long-tiles");
      const run = folio("build", source);
      expect(run.exitCode).toBe(1);
      // Six rows of three lead tiles: the rows after the first few pass the bottom margin.
      const rowLines = readFileSync(join(fixtures, "one-pager", "long-tiles.md"), "utf8")
        .split("\n")
        .flatMap((line, i) => (line === "```stat-row" ? [i + 1] : []));
      expect(rowLines.length).toBe(6);
      const failed = /^folio: build check "overflow" failed: page 1: component "stat-row" at line (\d+) passes the bottom margin by \d+\.\d mm$/m.exec(run.stderr);
      expect(failed, run.stderr).not.toBeNull();
      expect(rowLines.slice(1)).toContain(Number(failed?.[1]));
      expect(existsSync(join(workDir, "long-tiles", "long-tiles"))).toBe(false);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a grid of cards that does not fit the page fails the overflow check",
    () => {
      const source = fixtureSource("long-grid");
      const run = folio("build", source);
      expect(run.exitCode).toBe(1);
      expect(run.stderr).toMatch(/^folio: build check "overflow" failed: page 1: paragraph at line \d+ \(inside component "card" at line \d+\) passes the bottom margin by \d+\.\d mm$/m);
      expect(existsSync(join(workDir, "long-grid", "long-grid"))).toBe(false);
    },
    BUILD_TIMEOUT_MS,
  );

  // A measured fixed page that fits but prints to more PDF pages (a forced
  // page break, say) still fails. No source makes that through the command
  // today, so this proves the page count check at its own seam with a real
  // two-page PDF from the same Chrome.
  test(
    "a two-page PDF for a one-pager fails the page count check even when nothing overflows",
    async () => {
      const browser = await chromium.launch();
      let pdf: Buffer;
      try {
        const page = await browser.newPage();
        await page.setContent('<!doctype html><html><body><p>one</p><p style="break-before: page">two</p></body></html>');
        pdf = await page.pdf({ format: "A4" });
      } finally {
        await browser.close();
      }
      // The page text is in a host font, so the fonts embedded check fails too; this test reads only the page count line.
      const onePager = builtDocumentType("one-pager");
      if (onePager === undefined) throw new Error("one-pager is a built document type");
      await expect(checkPdf(new Uint8Array(pdf), onePager, loadStyle("gulf"), { model: "fixed", unit: "page", pages: [{ line: undefined, overflow: undefined }] }, [], { file: "made.md", text: "" })).rejects.toThrow(
        /^build check "page count" failed: the PDF has 2 pages, expected exactly 1 for document type one-pager \(fixed pages\)$/m,
      );
    },
    BUILD_TIMEOUT_MS,
  );
});

// Criterion 3: the measurement runs after fonts load. At the command seam
// every style font is inlined in the page as data (D31), so no source can make
// a font arrive late without a hidden switch in the command. This test proves
// it at the measuring function: Chrome asks for a font that the test holds
// back, and lets go of only after the measurement has started.
describe("measuring a fixed page", () => {
  const ORIGIN = "http://folio.invalid";
  const FONT = join(fixtures, "styles", "harbour", "fonts", "SpaceMono-Regular.ttf");
  // The frame: 170 x 100 mm. At 16px in the fallback font the text needs
  // about 2.5 times that height; at a fifth of the size (size-adjust) the late
  // font needs a small part of it.
  const FRAME = { pageRoots: "body", width: "170mm", height: "100mm" };
  const FRAME_HEIGHT_PX = (100 / 25.4) * 96;
  const TEXT = "The north lantern burns for nine hours on a full fill of oil. ".repeat(60);
  const HTML = `<!doctype html><html><head><style>
@font-face { font-family: "Late"; src: url(/late.ttf) format("truetype"); size-adjust: 20%; }
html { width: 170mm; }
body { margin: 0; font: 16px/normal "Late", serif; }
</style></head><body><p data-source-line="1">${TEXT}</p></body></html>`;
  const HOLD_MS = 500;

  type Measured = { document: { body: { getBoundingClientRect(): { height: number } }; fonts: Iterable<{ status: string }> } };

  test(
    "a font that arrives late gives no false overflow",
    async () => {
      const browser = await chromium.launch();
      try {
        const page = await browser.newPage();
        let release = () => {};
        const held = new Promise<void>((resolve) => {
          release = resolve;
        });
        await page.route(`${ORIGIN}/**`, async (route) => {
          const path = new URL(route.request().url()).pathname;
          if (path === "/") return route.fulfill({ contentType: "text/html", body: HTML });
          if (path === "/late.ttf") {
            await held;
            return route.fulfill({ contentType: "font/ttf", path: FONT });
          }
          return route.fulfill({ status: 404 });
        });
        await page.goto(`${ORIGIN}/`, { waitUntil: "domcontentloaded" });

        // While the font is held back, Chrome lays the text out in a fallback
        // font, and the text passes the bottom of the frame.
        const before = await page.evaluate(() => (globalThis as unknown as Measured).document.body.getBoundingClientRect().height);
        expect(before).toBeGreaterThan(FRAME_HEIGHT_PX);

        const measuring = measureFixedPages(page, FRAME);
        await Bun.sleep(HOLD_MS);
        release();
        expect(await measuring).toEqual([{ line: undefined, overflow: undefined }]);

        // The late font did arrive, and the text then fits.
        const after = await page.evaluate(() => {
          const { document } = globalThis as unknown as Measured;
          return { height: document.body.getBoundingClientRect().height, fonts: [...document.fonts].map((font) => font.status) };
        });
        expect(after.fonts).toEqual(["loaded"]);
        expect(after.height).toBeLessThan(FRAME_HEIGHT_PX);
      } finally {
        await browser.close();
      }
    },
    BUILD_TIMEOUT_MS,
  );
});
