// T1, T4, #43: the tile grid slide in PowerPoint. These tests run `folio build`
// on the sample deck and on a card fixture and read the outputs: the
// PowerPoint package (a zip of XML parts), the HTML file and the build's
// messages. Each
// card and each big number tile must be a native shape that holds its own
// text, placed from the same grid and regions as the HTML renderer (D11).
// The test reads the HTML renderer's places from the built HTML file in
// Chrome: an independent reference for the renderer, which never reads Chrome.
// Every deck build runs the text parity check (T4) and fails on a difference,
// so a clean build is the parity pass.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { chromium } from "playwright";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const sampleDeck = join(import.meta.dir, "..", "samples", "deck.md");
const cardsDeck = join(import.meta.dir, "fixtures", "deck", "tile-grid-cards.md");
const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load
/** DrawingML units per stage pixel: 914400 per inch, 144 stage pixels per inch (1920 over 13.333 inches). */
const EMU_PER_STAGE_PX = 914400 / 144;

let workDir: string;
type Built = { exitCode: number; pptx: Uint8Array; html: string; stderr: string; source: string };
const built: Record<string, Built> = {};

function build(name: string, source: string): Built {
  const dir = join(workDir, name);
  mkdirSync(dir, { recursive: true });
  const copy = join(dir, "source.md");
  copyFileSync(source, copy);
  const run = Bun.spawnSync(["bun", cli, "build", copy], { stdout: "pipe", stderr: "pipe" });
  const out = join(dir, "source");
  // A failed build writes nothing: the parity test below reports its messages, the other tests fail on the empty package.
  const pptx = run.exitCode === 0 ? new Uint8Array(readFileSync(join(out, "source.pptx"))) : new Uint8Array();
  return { exitCode: run.exitCode, pptx, html: join(out, "source.html"), stderr: run.stderr.toString(), source: copy };
}

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-tile-grid-"));
  built.sample = build("sample", sampleDeck);
  built.cards = build("cards", cardsDeck);
}, BUILD_TIMEOUT_MS * 2);

afterAll(() => rmSync(workDir, { recursive: true, force: true }));

const xmlParts = (pptx: Uint8Array) => Object.fromEntries(Object.entries(unzipSync(pptx)).filter(([name]) => /\.(xml|rels)$/.test(name)).map(([name, bytes]) => [name, strFromU8(bytes)]));
const slidePart = (pptx: Uint8Array, n: number) => xmlParts(pptx)[`ppt/slides/slide${n}.xml`]!;
function layoutPart(pptx: Uint8Array, n: number): string {
  const parts = xmlParts(pptx);
  const target = parts[`ppt/slides/_rels/slide${n}.xml.rels`]!.match(/Target="\.\.\/slideLayouts\/(slideLayout\d+\.xml)"/)![1]!;
  return parts[`ppt/slideLayouts/${target}`]!;
}

type Shape = { xml: string; placeholder: boolean; box: { x: number; y: number; width: number; height: number }; geometry: string | undefined; filled: boolean; text: string[] };

/** The shapes of a slide part in drawing order, with their box in stage pixels and their paragraphs. */
function shapes(xml: string): Shape[] {
  return [...xml.matchAll(/<p:sp>([\s\S]*?)<\/p:sp>/g)].map(([, sp]) => {
    const off = sp!.match(/<a:off x="(-?\d+)" y="(-?\d+)"\/>/);
    const ext = sp!.match(/<a:ext cx="(\d+)" cy="(\d+)"\/>/);
    const px = (emu: string | undefined) => Number(emu) / EMU_PER_STAGE_PX;
    return {
      xml: sp!,
      placeholder: /<p:ph\b/.test(sp!),
      box: { x: px(off?.[1]), y: px(off?.[2]), width: px(ext?.[1]), height: px(ext?.[2]) },
      geometry: sp!.match(/<a:prstGeom prst="(\w+)"/)?.[1],
      filled: /<a:solidFill>/.test(sp!.match(/<p:spPr>([\s\S]*?)<\/p:spPr>/)?.[1] ?? ""),
      text: [...sp!.matchAll(/<a:p>([\s\S]*?)<\/a:p>/g)].map(([, p]) => [...p!.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(([, t]) => t).join("")).filter((p) => p !== ""),
    };
  });
}

// tsconfig has no DOM types: the globals used inside page.evaluate, as tests/html-output.test.ts does.
type Rect = { left: number; top: number; width: number; height: number };
type BrowserGlobals = { document: { fonts: { ready: Promise<unknown> } } };
type BrowserElement = { getBoundingClientRect(): Rect; querySelectorAll(selector: string): ArrayLike<BrowserElement>; innerText: string };

/** The boxes, in stage pixels, of the elements the selector finds on one slide of the built HTML, as Chrome lays them out. */
async function htmlBoxes(html: string, slide: number, selector: string) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(`file://${html}`);
    await page.evaluate(() => (globalThis as unknown as BrowserGlobals).document.fonts.ready);
    return await page.$$eval(`section.slide[data-slide="${slide}"]`, (slides, sel) => {
      const s = slides[0] as unknown as BrowserElement;
      const frame = s.getBoundingClientRect();
      const scale = 1920 / frame.width;
      return Array.from(s.querySelectorAll(sel)).map((el) => {
        const r = el.getBoundingClientRect();
        return { x: (r.left - frame.left) * scale, y: (r.top - frame.top) * scale, width: r.width * scale, height: r.height * scale, text: el.innerText };
      });
    }, selector);
  } finally {
    await browser.close();
  }
}

const literalColours = (xml: string) => xml.match(/<a:(srgbClr|sysClr|scrgbClr|hslClr|prstClr)\b[^>]*>/g) ?? [];
const literalFaces = (xml: string) => [...xml.matchAll(/<a:(?:latin|ea|cs|sym)\b[^>]*typeface="([^"]*)"/g)].map(([, face]) => face!).filter((face) => !face.startsWith("+"));

/** The native shapes of a slide that hold a fill: the cards and the tiles. */
const filledShapes = (xml: string) => shapes(xml).filter((s) => !s.placeholder && s.filled);

const CASES = [
  { name: "the sample deck's bento", deck: "sample", slide: 1, selector: '[data-region="tiles"] .stat', count: 5 },
  { name: "a card grid", deck: "cards", slide: 1, selector: '[data-region="tiles"] .card', count: 4 },
  { name: "a row of three tiles", deck: "cards", slide: 2, selector: '[data-region="tiles"] .stat', count: 3 },
] as const;

describe("tile grid slide in PowerPoint (#43)", () => {
  for (const c of CASES) {
    test(`${c.name}: every card and tile is a native rounded shape that holds its own text, and the slide holds no picture`, async () => {
      const xml = slidePart(built[c.deck]!.pptx, c.slide);
      expect(xml).not.toContain("<p:pic>");
      const tiles = filledShapes(xml);
      expect(tiles).toHaveLength(c.count);
      for (const tile of tiles) expect(tile.geometry).toBe("roundRect");
      // Each shape holds the words its HTML card or tile prints, in reading order.
      const html = await htmlBoxes(built[c.deck]!.html, c.slide, c.selector);
      expect(tiles.map((t) => t.text.join(" ").replace(/\s+/g, " "))).toEqual(html.map((h) => h.text.replace(/\s+/g, " ").trim()));
    }, BUILD_TIMEOUT_MS);

    test(`${c.name}: the place and size of each card and tile equal the HTML renderer's, within one stage pixel`, async () => {
      const tiles = filledShapes(slidePart(built[c.deck]!.pptx, c.slide));
      const html = await htmlBoxes(built[c.deck]!.html, c.slide, c.selector);
      expect(tiles).toHaveLength(html.length);
      tiles.forEach((tile, i) => {
        for (const key of ["x", "y", "width", "height"] as const) {
          expect({ tile: i + 1, key, off: Math.abs(tile.box[key] - html[i]![key]) <= 1 }).toEqual({ tile: i + 1, key, off: true });
        }
      });
    }, BUILD_TIMEOUT_MS);

    test(`${c.name}: the slide part and its layout part hold no literal colour and no literal font name`, () => {
      for (const xml of [slidePart(built[c.deck]!.pptx, c.slide), layoutPart(built[c.deck]!.pptx, c.slide)]) {
        expect(literalColours(xml)).toEqual([]);
        expect(literalFaces(xml)).toEqual([]);
      }
    });
  }

  // #63: an empty region placeholder written after native shapes lies over
  // them in PowerPoint and takes the click meant for them (the tree in #63).
  test("nothing lies over the tiles in PowerPoint: every other shape that overlaps a tile is drawn before the tiles, and none is an empty placeholder", () => {
    for (const c of CASES) {
      const sp = shapes(slidePart(built[c.deck]!.pptx, c.slide));
      const tiles = filledShapes(slidePart(built[c.deck]!.pptx, c.slide));
      const first = sp.findIndex((s) => s.xml === tiles[0]!.xml);
      const overTiles = (s: Shape) => !tiles.some((t) => t.xml === s.xml) && tiles.some((t) => s.box.x < t.box.x + t.box.width && t.box.x < s.box.x + s.box.width && s.box.y < t.box.y + t.box.height && t.box.y < s.box.y + s.box.height);
      const name = (s: Shape) => s.xml.match(/<p:cNvPr id="\d+" name="([^"]*)"/)![1];
      expect({ case: c.name, after: sp.slice(first).filter(overTiles).map(name) }).toEqual({ case: c.name, after: [] });
      expect({ case: c.name, empty: sp.filter((s) => overTiles(s) && s.placeholder && s.text.length === 0).map(name) }).toEqual({ case: c.name, empty: [] });
    }
  });

  test("the label of a tile grid title is native text in its own shape, before the title, with no plain-text notice", () => {
    const sp = shapes(slidePart(built.sample!.pptx, 1));
    const label = sp.findIndex((s) => !s.placeholder && s.text.join(" ") === "2026 in numbers");
    const title = sp.findIndex((s) => /<p:ph\b[^>]*type="title"/.test(s.xml));
    expect(label).toBeGreaterThanOrEqual(0);
    expect(label).toBeLessThan(title);
    expect(sp[title]!.text).toEqual(["Six clinics, one shorter wait"]);
    // Gulf's mark is the grey part: the marked words are muted (accent 3) by theme reference, the others are ink (text 1).
    const runs = [...sp[title]!.xml.matchAll(/<a:r>([\s\S]*?)<\/a:r>/g)].map(([, r]) => ({ text: r!.match(/<a:t>([^<]*)<\/a:t>/)![1], colour: r!.match(/<a:schemeClr val="(\w+)"/)?.[1] }));
    expect(runs).toEqual([{ text: "Six clinics, ", colour: "tx1" }, { text: "one shorter wait", colour: "accent3" }]);
    // The tile grid slides: slide 1 of the sample deck (its slide 2, a chart, still writes its label as plain text) and both slides of the card fixture.
    expect(built.sample!.stderr.split("\n").filter((line) => / slide 1: /.test(line))).toEqual([]);
    expect(built.cards!.stderr).toBe("");
  });

  test("the text parity check passes for every tile grid slide: each deck builds and names no parity problem", () => {
    for (const deck of ["sample", "cards"]) {
      const { exitCode, stderr } = built[deck]!;
      expect({ deck, exitCode, parity: stderr.split("\n").filter((line) => line.includes('"text parity"')) }).toEqual({ deck, exitCode: 0, parity: [] });
    }
  });
});
