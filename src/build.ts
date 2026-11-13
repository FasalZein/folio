import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { parseSource } from "./components/named-block";
import { fillContents } from "./contents";
import { loadDataFile } from "./data-file";
import { FolioError } from "./errors";
import { splitSource } from "./front-matter";
import { writeOutputs } from "./outputs";
import { renderDocument } from "./render";
import { loadStyle } from "./style";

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

  // Check the front matter, the style and every component before anything is rendered or written.
  const { frontMatter, body, keyLines } = splitSource(readFileSync(source, "utf8"), sourcePath);
  // A style path in front matter is relative to the source; one from --style to the working folder.
  const style = styleOverride === undefined ? loadStyle(frontMatter.style, dirname(source)) : loadStyle(styleOverride);
  // D20: a data file path in front matter is relative to the source, like a style path.
  const data = frontMatter.data === undefined ? undefined : loadDataFile(frontMatter.data, dirname(source), { file: sourcePath, line: keyLines.get("data") ?? 1 });
  const tree = parseSource(body, sourcePath, data);
  fillContents(tree);
  const html = await renderDocument(tree, style, frontMatter);

  // D59: outputs go in a folder beside the source, named after the source.
  const name = basename(source, extname(source));
  const outputDir = join(dirname(source), name);
  return writeOutputs(html, outputDir, name, frontMatter.type, style);
}
