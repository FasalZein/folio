import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { parseSource } from "./components/named-block";
import { FolioError } from "./errors";
import { renderDocument } from "./render";
import { printPdf } from "./print";
import { loadStyle } from "./style";

export class SourceNotFoundError extends FolioError {
  constructor(path: string) {
    super(`source not found: ${path}`);
  }
}

/**
 * Builds a document source into a PDF in the given style (a style name or a
 * path to a style file) and returns the PDF path.
 */
export async function build(sourcePath: string, styleRef: string): Promise<string> {
  const source = resolve(sourcePath);
  if (!existsSync(source) || !statSync(source).isFile()) {
    throw new SourceNotFoundError(sourcePath);
  }

  // Check the style and every component before anything is rendered or written.
  const style = loadStyle(styleRef);
  const tree = parseSource(readFileSync(source, "utf8"), sourcePath);
  const html = await renderDocument(tree, style);

  // D59: outputs go in a folder beside the source, named after the source.
  const name = basename(source, extname(source));
  const outputDir = join(dirname(source), name);
  mkdirSync(outputDir, { recursive: true });
  const pdfPath = join(outputDir, `${name}.pdf`);
  await printPdf(html, pdfPath);
  return pdfPath;
}
