import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join } from "node:path";
import { checkPdf, type PowerPointOutput, type SourceText } from "./build-checks";
import type { DocumentType } from "./document-types";
import { FolioError } from "./errors";
import { measureLayout } from "./fixed-pages";
import { writePageImages } from "./page-images";
import { printPdf } from "./print";
import type { Style } from "./style";

declare const checkedPlace: unique symbol;

/**
 * The output folder of a source and the name its output files share (D59).
 * Only outputPlace makes one, so every output folder that writeOutputs
 * replaces has passed its check (#77).
 */
export type OutputPlace = { readonly dir: string; readonly name: string; readonly [checkedPlace]: true };

/**
 * The output folder of a source: a folder beside it, named after the source
 * without its extension (D59). A name that is not a plain folder name (..md
 * gives ".", ...md gives "..") would make the output folder the source's own
 * folder or its parent, which replaceOutputFolder would replace whole and so
 * delete; such a source fails here, before anything is rendered or written.
 * source is the absolute path; sourcePath, as given, locates the error.
 */
export function outputPlace(source: string, sourcePath: string): OutputPlace {
  const name = basename(source, extname(source));
  const dir = join(dirname(source), name);
  // join resolves "." and "..", so a name that is not a plain folder name moves dir out of the source folder.
  if (dirname(dir) !== dirname(source) || basename(dir) !== name) {
    throw new FolioError(`${sourcePath}: the file name gives no output folder beside the source (D59): without its extension it is "${name}"; rename the source`);
  }
  return { dir, name } as OutputPlace;
}

/**
 * Prints the page, runs the build checks (T3) and writes the page images, all
 * in a temporary folder. Only when every check passes are the PDF and the page
 * images copied into the output folder (D59), with the HTML file: the same
 * page that was printed (D8), which holds its fonts and styles. So a failed
 * build check leaves no output folder, and leaves the outputs of an earlier
 * build as they were. The output folder is replaced whole (replaceOutputFolder):
 * afterwards it holds only what this build wrote.
 * A deck also has its PowerPoint file (pptx), written beside the PDF.
 * Returns the PDF path in the output folder. source is the source path and text, for build check problems.
 */
export async function writeOutputs(html: string, place: OutputPlace, type: DocumentType, style: Style, pptx: PowerPointOutput | undefined, source: SourceText): Promise<string> {
  const { dir: outputDir, name } = place;
  const stage = mkdtempSync(join(tmpdir(), "folio-build-"));
  try {
    const stagedPdf = join(stage, `${name}.pdf`);
    const shown = await printPdf(html, stagedPdf, type, style);
    await checkPdf(new Uint8Array(readFileSync(stagedPdf)), type, style, await measureLayout(html, type, style, source.file), shown, source, pptx);
    const images = await writePageImages(stagedPdf, stage, name);

    const files: OutputFile[] = [{ name: `${name}.pdf`, from: stagedPdf }, ...images.map((image) => ({ name: basename(image), from: image }))];
    // Ticket #17: the HTML is already in memory, so it is written once the checks pass.
    files.push({ name: `${name}.html`, bytes: html });
    if (pptx !== undefined) files.push({ name: `${name}.pptx`, bytes: pptx.bytes });
    replaceOutputFolder(outputDir, files);
    return join(outputDir, `${name}.pdf`);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

/** A file of the output folder: copied from a staged file, or written from memory. */
export type OutputFile = { name: string; from: string } | { name: string; bytes: string | Uint8Array };

/**
 * Replaces the output folder with one that holds only the given files (#50).
 * The files are written into a new folder beside it first; only when every
 * file is written is the old folder moved aside, the new one moved into its
 * place, and the old one removed. So a write that fails part way leaves the
 * outputs of the earlier build whole, and a file that this build did not write
 * (the page images of extra pages, the .pptx of a source that was a deck) does
 * not stay. The two work folders have fixed names, so a build that was stopped
 * part way leaves at most those two, and the next build clears them.
 * A file or a link at the output folder name is refused, not replaced: it is
 * not a folder that a build wrote (an extensionless source is its own output
 * folder name).
 */
export function replaceOutputFolder(outputDir: string, files: readonly OutputFile[]): void {
  // Beside the output folder, so that a rename moves it and never copies it.
  const fresh = join(dirname(outputDir), `.${basename(outputDir)}.folio-new`);
  const aside = join(dirname(outputDir), `.${basename(outputDir)}.folio-old`);
  refuseNonFolder(outputDir);
  try {
    clearStoppedBuild(outputDir, fresh, aside);
    mkdirSync(fresh);
    for (const file of files) {
      if ("from" in file) copyFileSync(file.from, join(fresh, file.name));
      else writeFileSync(join(fresh, file.name), file.bytes);
    }
    swapIn(fresh, outputDir, aside);
  } catch (error) {
    rmSync(fresh, { recursive: true, force: true });
    throw new FolioError(`could not write the output folder ${outputDir}: ${(error as Error).message}; the outputs of the earlier build are unchanged`);
  }
  try {
    rmSync(aside, { recursive: true, force: true });
  } catch {
    // The new outputs are in place, so the build has succeeded. The old folder
    // stays aside, and clearStoppedBuild of the next build removes it.
  }
}

/** Fails, before anything is written or moved, when the output folder path is a file or a link. */
function refuseNonFolder(outputDir: string): void {
  // lstat: a link to a folder is refused too; a rename would replace the link, not write through it.
  const entry = lstatSync(outputDir, { throwIfNoEntry: false });
  if (entry === undefined || entry.isDirectory()) return;
  throw new FolioError(`could not write the output folder ${outputDir}: it is a file or a link, not a folder; move it or rename the source`);
}

/**
 * Clears what a stopped build left: its unfinished new folder, and the old
 * output folder it had moved aside. When it stopped between the two moves
 * there is no output folder, so the old one goes back first.
 */
function clearStoppedBuild(outputDir: string, fresh: string, aside: string): void {
  rmSync(fresh, { recursive: true, force: true });
  if (!existsSync(aside)) return;
  if (existsSync(outputDir)) rmSync(aside, { recursive: true, force: true });
  else renameSync(aside, outputDir);
}

/** Moves the old output folder aside and the new one into its place; on a failed second move the old one goes back. */
function swapIn(fresh: string, outputDir: string, aside: string): void {
  // A rename does not replace a folder that has files, so the old one moves first.
  const hadOutputs = existsSync(outputDir);
  if (hadOutputs) renameSync(outputDir, aside);
  try {
    renameSync(fresh, outputDir);
  } catch (error) {
    if (hadOutputs) renameSync(aside, outputDir);
    throw error;
  }
}
