import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { renderDocument } from "./render";
import { printPdf } from "./print";

export class SourceNotFoundError extends Error {
  constructor(path: string) {
    super(`source not found: ${path}`);
  }
}

/** Builds a document source into a PDF and returns the PDF path. */
export async function build(sourcePath: string): Promise<string> {
  const source = resolve(sourcePath);
  if (!existsSync(source) || !statSync(source).isFile()) {
    throw new SourceNotFoundError(sourcePath);
  }

  const html = await renderDocument(readFileSync(source, "utf8"));

  // D59: outputs go in a folder beside the source, named after the source.
  const name = basename(source, extname(source));
  const outputDir = join(dirname(source), name);
  mkdirSync(outputDir, { recursive: true });
  const pdfPath = join(outputDir, `${name}.pdf`);
  await printPdf(html, pdfPath);
  return pdfPath;
}
