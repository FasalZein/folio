import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { PowerPointOutput } from "./build-checks";
import { checkGrids } from "./components/grid";
import { parseSource, SourceCheckError } from "./components/named-block";
import { fillContents } from "./contents";
import { checkCovers, fillCover, readTitle } from "./cover";
import { loadDataFile } from "./data-file";
import { parseDeck } from "./deck";
import { renderDeck } from "./deck-render";
import { renderDeckPptx } from "./deck-pptx";
import { FolioError } from "./errors";
import { splitSource, type FrontMatter } from "./front-matter";
import { outputPlace, writeOutputs } from "./outputs";
import { renderDocument } from "./render";
import { applyKit, kitDefaultStyle, loadKit, type Kit } from "./kit";
import { checkVoice } from "./voice";
import { loadStyle, type Style } from "./style";

export class SourceNotFoundError extends FolioError {
  constructor(path: string) {
    super(`source not found: ${path}`);
  }
}

/**
 * Builds a document source into a PDF and one PNG per page, runs the build
 * checks on the PDF (T3), and returns the PDF path. The style is
 * the one its front matter names (D18), unless styleOverride (a style name or
 * a path to a style file, from --style) is given.
 */
export async function build(sourcePath: string, styleOverride: string | undefined): Promise<string> {
  const source = resolve(sourcePath);
  if (!existsSync(source) || !statSync(source).isFile()) {
    throw new SourceNotFoundError(sourcePath);
  }
  // D59: outputs go in a folder beside the source, named after the source.
  // Checked first (#77): a name such as ..md fails before anything is rendered or written.
  const place = outputPlace(source, sourcePath);

  // Check the front matter, the style and every component before anything is rendered or written.
  const text = readFileSync(source, "utf8");
  const { frontMatter, body, keyLines } = splitSource(text, sourcePath);
  const { style, kit } = styleWithKit(styleOverride, frontMatter, keyLines, source, sourcePath);
  const data = loadFrontMatterData(frontMatter, keyLines, source, sourcePath);
  if (kit !== undefined) checkVoice(text, kit, data, sourcePath);
  const { html, pptx, notices } = await renderBody(body, { file: sourcePath, dir: dirname(source) }, data, style, frontMatter, keyLines);

  const pdfPath = await writeOutputs(html, place, frontMatter.type, style, pptx, { file: sourcePath, text });
  // Content the PowerPoint file holds only as plain text is named, not
  // dropped; only a build that wrote its outputs names it.
  for (const notice of notices) console.error(`folio: ${notice}`);
  return pdfPath;
}

type SourceData = Parameters<typeof parseSource>[3];

/**
 * D28, D115, D117: the style with the kit that front matter names over it, if
 * any. The style comes from --style, else the front matter style, else the
 * kit's default style. A style path from --style is relative to the working
 * folder, one in front matter to the source, and a kit's default to the kit folder.
 */
function styleWithKit(styleOverride: string | undefined, frontMatter: FrontMatter, keyLines: ReadonlyMap<string, number>, source: string, sourcePath: string): { style: Style; kit: Kit | undefined } {
  const named = styleOverride !== undefined ? loadStyle(styleOverride) : frontMatter.style !== undefined ? loadStyle(frontMatter.style, dirname(source)) : undefined;
  if (frontMatter.kit === undefined) {
    // The front matter check makes sure a source with no kit names a style.
    if (named === undefined) throw new Error("front matter check passed with neither a style nor a kit");
    return { style: named, kit: undefined };
  }
  const at = { file: sourcePath, line: keyLines.get("kit") ?? 1 };
  const kit = loadKit(frontMatter.kit, dirname(source), at);
  return { style: applyKit(named ?? kitDefaultStyle(kit, at), kit, at), kit };
}

/** The data file that front matter names, if any. keyLines gives the line of the data key for error messages. */
function loadFrontMatterData(frontMatter: FrontMatter, keyLines: ReadonlyMap<string, number>, source: string, sourcePath: string): SourceData {
  if (frontMatter.data === undefined) return undefined;
  // D20: a data file path in front matter is relative to the source, like a style path.
  return loadDataFile(frontMatter.data, dirname(source), { file: sourcePath, line: keyLines.get("data") ?? 1 });
}

/**
 * Checks and renders the body of a document: a deck as slides, in HTML and as
 * a PowerPoint file (D41), any other type as flowing pages in HTML only.
 */
async function renderBody(body: string, { file: sourcePath, dir }: { file: string; dir: string }, data: SourceData, style: Style, frontMatter: FrontMatter, keyLines: ReadonlyMap<string, number>): Promise<{ html: string; pptx: PowerPointOutput | undefined; notices: readonly string[] }> {
  if (frontMatter.type.name === "deck") {
    const deck = parseDeck(body, sourcePath, dir, data);
    const pptx = await renderDeckPptx(deck, style, sourcePath);
    return { html: await renderDeck(deck, style, frontMatter), pptx, notices: pptx.notices };
  }
  // D77, D78: the title may mark words; the cover draws them, the page furniture shows the plain title.
  const title = readTitle(frontMatter, keyLines, sourcePath, data);
  const tree = parseSource(body, sourcePath, dir, data, frontMatter.type);
  // After the schema check: a span is checked against the grid's columns only once both are valid.
  const grids = checkGrids(tree, sourcePath);
  if (grids.length > 0) throw new SourceCheckError(grids, [], []);
  checkCovers(tree, sourcePath, data);
  fillContents(tree);
  fillCover(tree, frontMatter, title);
  return { html: await renderDocument(tree, style, { ...frontMatter, title: title.text }), pptx: undefined, notices: [] };
}
