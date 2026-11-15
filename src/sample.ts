import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { chromium } from "playwright";
import { build } from "./build";
import { blockRequests } from "./offline-page";
import { loadStyle } from "./style";

// D33, D71: the sample sheet of a style. Two sources ship with folio in
// samples/: the A4 document (cover, text page, stats page) and the deck (tile
// grid, chart, timeline slides). The command copies them into a sample folder
// in the working folder, with the named style in their front matter, and builds
// each with folio build, so every build check runs (T3) and the outputs go in a
// folder beside each source (D59). Then it draws one contact image of every page.

const SAMPLES = join(import.meta.dir, "..", "samples");
export const SAMPLE_SOURCES = ["sheet.md", "deck.md"] as const;
const CONTACT_NAME = "contact.png";

/** The front matter style line of a shipped sample source. */
const STYLE_LINE = /^style: .*$/m;

/** A slash, a backslash or a .json ending makes a style reference a path (as in src/style.ts). */
const isStylePath = (ref: string) => /[/\\]|\.json$/.test(ref);

/**
 * The folder name for a style: <name>-sample, where a path names the style by
 * its folder (tests/fixtures/styles/harbour gives harbour-sample).
 */
function sampleFolderName(ref: string): string {
  const name = isStylePath(ref) ? basename(ref.replace(/[/\\]style\.json$|[/\\]+$/, "")).replace(/\.json$/, "") : ref;
  return `${name}-sample`;
}

/**
 * Builds the sample sheet of a style (a name or a path, as --style takes) in
 * <working folder>/<style>-sample/ and returns what it wrote, one path a line.
 * An unknown style fails before anything is written.
 */
export async function buildSample(ref: string, workDir = process.cwd()): Promise<string> {
  loadStyle(ref, workDir);
  // A path in front matter is relative to the source, so the copy names the style by its absolute path.
  const styleValue = isStylePath(ref) ? resolve(workDir, ref) : ref;
  const folder = join(workDir, sampleFolderName(ref));
  mkdirSync(folder, { recursive: true });
  const written: string[] = [];
  const pages: string[] = [];
  for (const name of SAMPLE_SOURCES) {
    const source = join(folder, name);
    const text = readFileSync(join(SAMPLES, name), "utf8").replace(STYLE_LINE, `style: ${JSON.stringify(styleValue)}`);
    writeFileSync(source, text);
    const pdf = await build(source, undefined);
    const outputDir = join(folder, basename(name, ".md"));
    const images = readdirSync(outputDir).filter((file) => file.endsWith(".png")).sort().map((file) => join(outputDir, file));
    written.push(pdf, ...images);
    pages.push(...images);
  }
  const contact = join(folder, CONTACT_NAME);
  await writeContactImage(pages, contact);
  written.push(contact);
  return written.join("\n");
}

/** Contact image width in pixels; each row of pages is scaled to fill it. */
const CONTACT_WIDTH = 2400;
/** Space around and between the page images, in pixels. */
const CONTACT_GAP = 24;
/** The ground of the contact image: a grey a little darker than a light paper, so page edges show. */
const CONTACT_GROUND = "#d9dbdd";

/**
 * Draws every page image into one PNG: the document pages in the first row and
 * the slides in the second, each row scaled to the same width, on a grey ground.
 */
async function writeContactImage(pages: readonly string[], path: string): Promise<void> {
  const rows = [pages.filter((page) => basename(page).startsWith("sheet-")), pages.filter((page) => basename(page).startsWith("deck-"))];
  const img = (page: string) => `<img src="data:image/png;base64,${readFileSync(page).toString("base64")}">`;
  // The contact image is a proof image, not a page of the style, so it names
  // no role: its few values are the constants above.
  const html = `<!doctype html><html><head><style>
body { margin: 0; padding: ${CONTACT_GAP}px; background: ${CONTACT_GROUND}; width: ${CONTACT_WIDTH}px; box-sizing: border-box; }
.row { display: flex; gap: ${CONTACT_GAP}px; margin-bottom: ${CONTACT_GAP}px; }
.row:last-child { margin-bottom: 0; }
.row img { flex: 1 1 0; min-width: 0; height: auto; }
</style></head><body>${rows.map((row) => `<div class="row">${row.map(img).join("")}</div>`).join("")}</body></html>`;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: CONTACT_WIDTH, height: 800 } });
    // The page holds only data URLs; nothing loads from the network or from files.
    const checkRequests = await blockRequests(page, (url) => url.startsWith("data:"));
    await page.setContent(html, { waitUntil: "load" });
    checkRequests();
    writeFileSync(path, await page.screenshot({ fullPage: true, type: "png" }));
  } finally {
    await browser.close();
  }
}
