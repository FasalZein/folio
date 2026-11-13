import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { parseSource } from "./components/named-block";
import { FolioError } from "./errors";
import { splitSource } from "./front-matter";
import { renderDocument } from "./render";
import { printPdf } from "./print";
import { loadStyle } from "./style";

export class SourceNotFoundError extends FolioError {
  constructor(path: string) {
    super(`source not found: ${path}`);
  }
}

/**
 * Builds a document source into a PDF and returns the PDF path. The style is
 * the one its front matter names (D18), unless styleOverride (a style name or
 * a path to a style file, from --style) is given.
 */
export async function build(sourcePath: string, styleOverride: string | undefined): Promise<string> {
  const source = resolve(sourcePath);
  if (!existsSync(source) || !statSync(source).isFile()) {
    throw new SourceNotFoundError(sourcePath);
  }

  // Check the front matter, the style and every component before anything is rendered or written.
  const { frontMatter, body } = splitSource(readFileSync(source, "utf8"), sourcePath);
  // A style path in front matter is relative to the source; one from --style to the working folder.
  const style = styleOverride === undefined ? loadStyle(frontMatter.style, dirname(source)) : loadStyle(styleOverride);
  const tree = parseSource(body, sourcePath);
  const html = await renderDocument(tree, style, frontMatter);

  // D59: outputs go in a folder beside the source, named after the source.
  const name = basename(source, extname(source));
  const outputDir = join(dirname(source), name);
  mkdirSync(outputDir, { recursive: true });
  const pdfPath = join(outputDir, `${name}.pdf`);
  await printPdf(html, pdfPath);
  return pdfPath;
}
