import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { checkPdf, type PowerPointOutput } from "./build-checks";
import type { DocumentType } from "./document-types";
import { measureLayout } from "./fixed-pages";
import { writePageImages } from "./page-images";
import { printPdf } from "./print";
import type { Style } from "./style";

/**
 * Prints the page, runs the build checks (T3) and writes the page images, all
 * in a temporary folder. Only when every check passes are the PDF and the page
 * images copied into the output folder (D59), with the HTML file: the same
 * page that was printed (D8), which holds its fonts and styles. So a failed
 * build check leaves no output folder, and leaves the outputs of an earlier
 * build as they were.
 * A deck also has its PowerPoint file (pptx), written beside the PDF.
 * Returns the PDF path in the output folder. file is the source path, for build check problems.
 */
export async function writeOutputs(html: string, outputDir: string, name: string, type: DocumentType, style: Style, pptx: PowerPointOutput | undefined, file: string): Promise<string> {
  const stage = mkdtempSync(join(tmpdir(), "folio-build-"));
  try {
    const stagedPdf = join(stage, `${name}.pdf`);
    const shown = await printPdf(html, stagedPdf, type, style);
    await checkPdf(new Uint8Array(readFileSync(stagedPdf)), type, style, await measureLayout(html, type, style, file), shown, pptx);
    const images = await writePageImages(stagedPdf, stage, name);

    mkdirSync(outputDir, { recursive: true });
    removeOldPageImages(outputDir, name);
    const pdfPath = join(outputDir, `${name}.pdf`);
    copyFileSync(stagedPdf, pdfPath);
    for (const image of images) copyFileSync(image, join(outputDir, basename(image)));
    // Ticket #17: the HTML is already in memory, so it is written once the checks pass.
    writeFileSync(join(outputDir, `${name}.html`), html);
    if (pptx !== undefined) writeFileSync(join(outputDir, `${name}.pptx`), pptx.bytes);
    return pdfPath;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

/** Removes the page images of an earlier build, which may have had more pages. */
function removeOldPageImages(outputDir: string, name: string): void {
  if (!existsSync(outputDir)) return;
  const pageImage = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-page-\\d+\\.png$`);
  for (const file of readdirSync(outputDir)) {
    if (pageImage.test(file)) rmSync(join(outputDir, file));
  }
}
