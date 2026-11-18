import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { chromium } from "playwright";
import { build } from "./build";
import { FolioError } from "./errors";
import { findKit, isKitPath } from "./kit";
import { blockRequests } from "./offline-page";
import { loadStyle } from "./style";

// D33, D71: the sample sheet of a style. Two sources ship with folio in
// samples/: the A4 document (cover, text page, stats page) and the deck (tile
// grid, chart, timeline slides). The command copies them into a sample folder
// in the working folder, with the named style in their front matter, and builds
// each with folio build, so every build check runs (T3) and the outputs go in a
// folder beside each source (D59). Then it draws one contact image of the pages
// and one of the slides (D120). D120: a kit (register name or path) goes in the
// front matter of both copies; with no style, the kit's default style is used (D117).

const SAMPLES = join(import.meta.dir, "..", "samples");
export const SAMPLE_SOURCES = ["sheet.md", "deck.md"] as const;
/** D120: one contact image of the document pages and one of the slides; the name says which. */
const CONTACTS = [
  { source: "sheet", name: "contact-pages.png" },
  { source: "deck", name: "contact-slides.png" },
] as const;

/** The front matter style line of a shipped sample source. */
const STYLE_LINE = /^style: .*$/m;

/** A slash, a backslash or a .json ending makes a style reference a path (as in src/style.ts). */
const isStylePath = (ref: string) => /[/\\]|\.json$/.test(ref);

/**
 * The folder name for a style: <name>-sample, where a path names the style by
 * its folder (tests/fixtures/styles/harbour gives harbour-sample). The path is
 * resolved first, so ./ inside a style folder names that folder, not "." (#69).
 */
function styleFolderName(ref: string, workDir: string): string {
  return isStylePath(ref) ? basename(resolve(workDir, ref).replace(/[/\\]style\.json$/, "")).replace(/\.json$/, "") : ref;
}

/** The front matter lines and the folder name of a sample: <style>-sample, <kit>-sample or <style>-<kit>-sample. */
type SampleChoice = { lines: string; folderName: string };

/**
 * Checks the style and the kit before anything is written, so an unknown style
 * or kit, or a kit with no default style when no style is named, fails first.
 */
function sampleChoice(style: string | undefined, kit: string | undefined, workDir: string): SampleChoice {
  const names: string[] = [];
  const lines: string[] = [];
  if (style !== undefined) {
    loadStyle(style, workDir);
    // A path in front matter is relative to the source, so the copy names the style by its absolute path.
    lines.push(`style: ${JSON.stringify(isStylePath(style) ? resolve(workDir, style) : style)}`);
    names.push(styleFolderName(style, workDir));
  }
  if (kit !== undefined) {
    const found = findKit(kit, workDir);
    if (style === undefined) {
      if (found.style === undefined) throw new FolioError(`kit "${found.name}" names no default style; name one: folio sample <style> --kit ${kit}`);
      loadStyle(found.style, found.folder);
    }
    lines.push(`kit: ${JSON.stringify(isKitPath(kit) ? found.folder : kit)}`);
    names.push(isKitPath(kit) ? basename(found.folder) : kit);
  }
  return { lines: lines.join("\n"), folderName: `${names.join("-")}-sample` };
}

/**
 * Makes the sample folder and writes the shipped sources into it, with the
 * style line set to styleLine. A folder that cannot be made or written (a
 * read-only working folder, a file at the folder name) fails with one line
 * that names the folder (#69).
 */
function writeSampleSources(folder: string, styleLine: string): void {
  try {
    mkdirSync(folder, { recursive: true });
    // A replacer function: a string replacement would read $& or $' in a style path as a pattern.
    for (const name of SAMPLE_SOURCES) writeFileSync(join(folder, name), readFileSync(join(SAMPLES, name), "utf8").replace(STYLE_LINE, () => styleLine));
  } catch (error) {
    throw new FolioError(`could not write the sample folder ${folder}: ${(error as Error).message}`);
  }
}

/**
 * Builds the sample sheet of a style (a name or a path, as --style takes), a
 * kit (a register name or a path), or both, in <working folder>/<name>-sample/
 * and returns what it wrote, one path a line. An unknown style or kit fails
 * before anything is written. A second run writes the same files over the
 * first: the build replaces each output folder whole.
 */
export async function buildSample(style: string | undefined, kit: string | undefined, workDir = process.cwd()): Promise<string> {
  const choice = sampleChoice(style, kit, workDir);
  const folder = join(workDir, choice.folderName);
  writeSampleSources(folder, choice.lines);
  const written: string[] = [];
  for (const name of SAMPLE_SOURCES) {
    const pdf = await build(join(folder, name), undefined);
    const outputDir = join(folder, basename(name, ".md"));
    written.push(pdf, ...pageImages(outputDir));
  }
  for (const { source, name } of CONTACTS) {
    const contact = join(folder, name);
    await writeContactImage(pageImages(join(folder, source)), contact);
    written.push(contact);
  }
  return written.join("\n");
}

/** The page images that the build wrote in an output folder, in page order. */
const pageImages = (outputDir: string) => readdirSync(outputDir).filter((file) => file.endsWith(".png")).sort().map((file) => join(outputDir, file));

/** Contact image width in pixels; each row of pages is scaled to fill it. */
const CONTACT_WIDTH = 2400;
/** Space around and between the page images, in pixels. */
const CONTACT_GAP = 24;
/** The viewport height; the full-page screenshot grows to the row, so a short row of slides leaves no empty ground below. */
const CONTACT_MIN_HEIGHT = 1;
/** The ground of the contact image: a grey a little darker than a light paper, so page edges show. */
const CONTACT_GROUND = "#d9dbdd";

/** Draws the page images side by side into one PNG, one row scaled to the contact width, on a grey ground. */
async function writeContactImage(pages: readonly string[], path: string): Promise<void> {
  const img = (page: string) => `<img src="data:image/png;base64,${readFileSync(page).toString("base64")}">`;
  // The contact image is a proof image, not a page of the style, so it names
  // no role: its few values are the constants above.
  const html = `<!doctype html><html><head><style>
body { margin: 0; padding: ${CONTACT_GAP}px; background: ${CONTACT_GROUND}; width: ${CONTACT_WIDTH}px; box-sizing: border-box; }
.row { display: flex; gap: ${CONTACT_GAP}px; margin-bottom: ${CONTACT_GAP}px; }
.row:last-child { margin-bottom: 0; }
.row img { flex: 1 1 0; min-width: 0; height: auto; }
</style></head><body><div class="row">${pages.map(img).join("")}</div></body></html>`;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: CONTACT_WIDTH, height: CONTACT_MIN_HEIGHT } });
    // The page holds only data URLs; nothing loads from the network or from files.
    const checkRequests = await blockRequests(page, (url) => url.startsWith("data:"));
    await page.setContent(html, { waitUntil: "load" });
    checkRequests();
    writeFileSync(path, await page.screenshot({ fullPage: true, type: "png" }));
  } finally {
    await browser.close();
  }
}
