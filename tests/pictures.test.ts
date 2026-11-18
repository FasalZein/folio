// D109, D111: a picture (![description](path "Caption")) builds on report and
// one-pager pages. T1: the command is the test seam. These tests run
// `folio build` and `folio describe` as a subprocess on fixture sources and
// inspect only the PDF (its drawn images, its text and its structure tree),
// stderr, stdout and the exit code. The fixture pictures are committed files
// of known size: harbour.png is 120 x 90 pixels, quay.jpg 160 x 80, tower.png
// 30 x 200, and beacon.gif is a GIF.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getDocumentProxy, getResolvedPDFJS } from "unpdf";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures", "pictures");
const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load
const PT_PER_MM = 72 / 25.4;
/** The Gulf column on A4: 210 mm less the 14 mm left and right page margins (styles/gulf/style.json). */
const COLUMN = { leftPt: 14 * PT_PER_MM, widthPt: (210 - 14 - 14) * PT_PER_MM };
/** How far a measured edge may differ from its expected place, in PDF points: Chrome rounds to its own device units. */
const EDGE_TOLERANCE_PT = 1;
/** How far a drawn width to height ratio may differ from the file's own. */
const RATIO_TOLERANCE = 0.01;

let workDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-pictures-"));
  // Each source names its pictures relative to itself: copy the whole folder.
  for (const file of readdirSync(fixtures)) copyFileSync(join(fixtures, file), join(workDir, file));
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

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

type Matrix = [number, number, number, number, number, number];
const multiply = (m: Matrix, n: Matrix): Matrix => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];

/** A drawn image on a PDF page: its box in PDF points (y up from the page foot) and its size in pixels. */
type DrawnImage = { left: number; right: number; bottom: number; top: number; pixels: { width: number; height: number } };

/** Every image drawn on a page, read from its drawing operators: the image fills the unit square of the current matrix. */
async function drawnImages(page: Awaited<ReturnType<Awaited<ReturnType<typeof getDocumentProxy>>["getPage"]>>): Promise<DrawnImage[]> {
  const { OPS } = await getResolvedPDFJS();
  const { fnArray, argsArray } = await page.getOperatorList();
  const stack: Matrix[] = [];
  let ctm: Matrix = [1, 0, 0, 1, 0, 0];
  const images: DrawnImage[] = [];
  fnArray.forEach((fn, i) => {
    const args = argsArray[i] as unknown[];
    if (fn === OPS.save) stack.push(ctm);
    if (fn === OPS.restore) ctm = stack.pop() ?? ctm;
    if (fn === OPS.transform) ctm = multiply(ctm, args as Matrix);
    if (fn === OPS.paintImageXObject) {
      const xs = [ctm[4], ctm[4] + ctm[0]];
      const ys = [ctm[5], ctm[5] + ctm[3]];
      images.push({ left: Math.min(...xs), right: Math.max(...xs), bottom: Math.min(...ys), top: Math.max(...ys), pixels: { width: args[1] as number, height: args[2] as number } });
    }
  });
  return images;
}

type StructNode = { role?: string; alt?: string; children?: StructNode[] };

/** The alternative text of every Figure in a page's structure tree, in reading order. */
function figureAlts(node: StructNode): string[] {
  const own = node.role === "Figure" && node.alt !== undefined ? [node.alt] : [];
  return [...own, ...(node.children ?? []).flatMap(figureAlts)];
}

describe("pictures on report pages", () => {
  test(
    "a PNG and a JPEG take the column width with their proportions, carry their description as alternative text, and the caption prints under its picture",
    async () => {
      const run = folio("build", join(workDir, "report.md"));
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);

      const pdf = await getDocumentProxy(new Uint8Array(readFileSync(join(workDir, "report", "report.pdf"))));
      const drawn: DrawnImage[] = [];
      const alts: string[] = [];
      let caption: { y: number; page: number } | undefined;
      for (let n = 1; n <= pdf.numPages; n++) {
        const page = await pdf.getPage(n);
        drawn.push(...(await drawnImages(page)));
        alts.push(...figureAlts((await page.getStructTree()) as StructNode));
        const item = (await page.getTextContent()).items.find((it) => "str" in it && it.str === "The north wall at dusk");
        if (item !== undefined && "transform" in item) caption = { y: item.transform[5] as number, page: n };
      }

      // The files' own sizes, in file order: the PNG, then the JPEG.
      expect(drawn.map((image) => image.pixels)).toEqual([{ width: 120, height: 90 }, { width: 160, height: 80 }]);
      for (const image of drawn) {
        expect(Math.abs(image.left - COLUMN.leftPt)).toBeLessThanOrEqual(EDGE_TOLERANCE_PT);
        expect(Math.abs(image.right - image.left - COLUMN.widthPt)).toBeLessThanOrEqual(EDGE_TOLERANCE_PT);
        const ratio = (image.right - image.left) / (image.top - image.bottom);
        expect(Math.abs(ratio - image.pixels.width / image.pixels.height)).toBeLessThanOrEqual(RATIO_TOLERANCE);
      }
      expect(alts).toEqual(["The north harbour wall with the lantern on its end", "The east quay with two moored boats"]);
      // The caption's baseline is below the PNG's lower edge, on the same page.
      expect(caption?.page).toBe(1);
      expect(caption!.y).toBeLessThan(drawn[0]!.bottom);
    },
    BUILD_TIMEOUT_MS,
  );

  test("a missing file, a GIF, a path with a per cent sign and an empty description each fail at their line with the reason, and no output is written", () => {
    const source = join(workDir, "bad.md");
    const run = folio("build", source);

    expect(run.exitCode).toBe(1);
    const reported = run.stderr.split("\n").filter((line) => line.startsWith("folio: "));
    expect(reported).toEqual([
      expect.stringMatching(new RegExp(`^folio: ${source}:${lineOf("bad", "shutter.png")}: picture "shutter.png": no file at .*shutter\\.png`)),
      expect.stringMatching(new RegExp(`^folio: ${source}:${lineOf("bad", "beacon.gif")}: picture "beacon.gif": the file is not a PNG or JPEG file`)),
      expect.stringMatching(new RegExp(`^folio: ${source}:${lineOf("bad", "100%.png")}: picture "100%.png": no file at .*/100%\\.png: `)),
      expect.stringMatching(new RegExp(`^folio: ${source}:${lineOf("bad", "![](")}: picture "harbour.png": the description is empty`)),
    ]);
    expect(existsSync(join(workDir, "bad"))).toBe(false);
  });
});

describe("a picture on a one-pager", () => {
  test(
    "a picture that pushes content off the page fails the overflow check at its line",
    () => {
      const run = folio("build", join(workDir, "tall.md"));

      expect(run.exitCode).toBe(1);
      expect(run.stderr).toMatch(new RegExp(`^folio: build check "overflow" failed: page 1: picture at line ${lineOf("tall", "tower.png")} passes the bottom margin by \\d+\\.\\d mm$`, "m"));
    },
    BUILD_TIMEOUT_MS,
  );
});

describe("folio describe", () => {
  test("lists the picture form", () => {
    const run = folio("describe");
    expect(run.exitCode).toBe(0);
    const line = run.stdout.split("\n").find((text) => text.startsWith('picture: ![description](path "Caption")'));
    // Every built page type takes pictures; the deck does not yet.
    expect(line).toContain("report, one-pager;");
    expect(line).toContain("Not on slides yet");
  });
});
