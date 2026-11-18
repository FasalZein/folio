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
import { strFromU8, unzipSync } from "fflate";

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
    // Every built page type takes pictures in its column; a deck in a slide region.
    expect(line).toContain("report, one-pager;");
    expect(line).toContain("On a deck a picture stands alone in a slide region");
  });
});

/** The slide grid (D13): 1920 by 1080 stage pixels on PowerPoint's 13.333 inch slide, so one stage pixel is 6350 EMU. */
const STAGE_WIDTH = 1920;
const EMU_PER_STAGE_PIXEL = 914_400 / (STAGE_WIDTH / (40 / 3));
/** D110, D111: the statement region and the cover's subtitle region (src/slide-layouts.ts), in stage pixels. */
const REGIONS = [
  { x: 160, y: 200, width: 1600, height: 440 },
  { x: 160, y: 700, width: 1600, height: 200 },
];
const DESCRIPTIONS = ["The north harbour wall with the lantern on its end", "The east quay with two moored boats"];
/** How far a PDF or PowerPoint picture box may differ from the expected one, in stage pixels (the ticket's measure). */
const STAGE_TOLERANCE = 1;
/** Chrome lays a slide out in whole CSS pixels: on the 1280 px wide deck page one is 1.5 stage pixels, so a PDF edge may lie that far off. */
const CHROME_TOLERANCE = 1.5;

type StageBox = { x: number; y: number; width: number; height: number };

/** D111: the whole picture as large as fits in the region, centred: the expected box, worked out here from the file sizes. */
function contained(pixels: { width: number; height: number }, region: StageBox): StageBox {
  const scale = Math.min(region.width / pixels.width, region.height / pixels.height);
  const width = pixels.width * scale;
  const height = pixels.height * scale;
  return { x: region.x + (region.width - width) / 2, y: region.y + (region.height - height) / 2, width, height };
}

const expectBoxNear = (actual: StageBox, expected: StageBox, tolerance = STAGE_TOLERANCE) => {
  for (const key of ["x", "y", "width", "height"] as const) expect(Math.abs(actual[key] - expected[key])).toBeLessThanOrEqual(tolerance);
};

/** Whether a box lies inside a region, up to Chrome's rounding. */
const expectInside = (box: StageBox, region: StageBox) => {
  expect(box.x).toBeGreaterThanOrEqual(region.x - CHROME_TOLERANCE);
  expect(box.y).toBeGreaterThanOrEqual(region.y - CHROME_TOLERANCE);
  expect(box.x + box.width).toBeLessThanOrEqual(region.x + region.width + CHROME_TOLERANCE);
  expect(box.y + box.height).toBeLessThanOrEqual(region.y + region.height + CHROME_TOLERANCE);
};

/** The box of a PowerPoint picture in stage pixels. */
function pictureBox(pic: string): StageBox {
  const [, x, y] = pic.match(/<a:off x="(\d+)" y="(\d+)"/)!;
  const [, cx, cy] = pic.match(/<a:ext cx="(\d+)" cy="(\d+)"/)!;
  return { x: Number(x) / EMU_PER_STAGE_PIXEL, y: Number(y) / EMU_PER_STAGE_PIXEL, width: Number(cx) / EMU_PER_STAGE_PIXEL, height: Number(cy) / EMU_PER_STAGE_PIXEL };
}

describe("a picture in a slide region (D110, D111)", () => {
  test(
    "shows whole inside its region in the PDF and is one native picture with its description at the same box in the PowerPoint file, with no empty placeholder",
    async () => {
      const run = folio("build", join(workDir, "deck.md"));
      // The build runs every build check, the text parity check (T4) included: a failed check is an error line.
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);

      const pdf = await getDocumentProxy(new Uint8Array(readFileSync(join(workDir, "deck", "deck.pdf"))));
      const pptx = unzipSync(new Uint8Array(readFileSync(join(workDir, "deck", "deck.pptx"))));
      const files = [{ width: 120, height: 90 }, { width: 160, height: 80 }];
      for (const [i, region] of REGIONS.entries()) {
        const page = await pdf.getPage(i + 1);
        const scale = STAGE_WIDTH / page.view[2]!;
        const pageHeight = page.view[3]!;
        const [image, ...others] = await drawnImages(page);
        expect(others).toEqual([]);
        expect(image!.pixels).toEqual(files[i]!);
        const expected = contained(files[i]!, region);
        const pdfBox = { x: image!.left * scale, y: (pageHeight - image!.top) * scale, width: (image!.right - image!.left) * scale, height: (image!.top - image!.bottom) * scale };
        expectInside(pdfBox, region);
        expect(Math.abs(pdfBox.width / pdfBox.height - files[i]!.width / files[i]!.height)).toBeLessThanOrEqual(RATIO_TOLERANCE);
        expectBoxNear(pdfBox, expected, CHROME_TOLERANCE);
        expect(figureAlts((await page.getStructTree()) as StructNode)).toEqual([DESCRIPTIONS[i]!]);

        const slide = strFromU8(pptx[`ppt/slides/slide${i + 1}.xml`]!);
        const pictures = [...slide.matchAll(/<p:pic>[\s\S]*?<\/p:pic>/g)].map(([pic]) => pic);
        expect(pictures).toHaveLength(1);
        expect(pictures[0]).toContain(`descr="${DESCRIPTIONS[i]}"`);
        expectBoxNear(pictureBox(pictures[0]!), expected);
        // #63: the picture's region has no placeholder on the slide.
        expect(slide).not.toMatch(/<p:cNvPr id="\d+" name="(statement|subtitle)"/);
      }
    },
    BUILD_TIMEOUT_MS,
  );

  test("a picture beside other blocks, a slide picture caption and a picture in speaker notes each fail at their line", () => {
    const source = join(workDir, "bad-deck.md");
    const run = folio("build", source);

    expect(run.exitCode).toBe(1);
    const reported = run.stderr.split("\n").filter((line) => line.startsWith("folio: "));
    expect(reported).toEqual([
      `folio: ${source}:${lineOf("bad-deck", "harbour.png")}: picture "The north harbour wall with the lantern on its end": a picture on a slide stands alone in its region: move the other blocks of the region to another region or slide`,
      `folio: ${source}:${lineOf("bad-deck", "quay.jpg")}: picture "The east quay with two moored boats": a picture in a slide region takes no caption yet: remove the "Caption" text, or write it in another region`,
      `folio: ${source}:${lineOf("bad-deck", "tower.png")}: picture "tower.png": speaker notes are plain text and hold no picture: put the picture in a slide region`,
    ]);
    expect(existsSync(join(workDir, "bad-deck"))).toBe(false);
  }, BUILD_TIMEOUT_MS);
});
