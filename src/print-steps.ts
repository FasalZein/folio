import type { Page } from "playwright";
import { getDocumentProxy } from "unpdf";

// D9: folio fills what Chrome cannot print (contents page numbers, the
// running header) in its own build step. Each step reads a printed PDF and
// either accepts it or writes a change into the browser page; the page is
// then printed again. A PDF is returned only when every step accepts it, so
// each step is checked against the final PDF.

/** A PDF document as pdf.js reads it. */
export type PdfDocument = Awaited<ReturnType<typeof getDocumentProxy>>;

/** Writes a change into the browser page before the next print. */
export type PageChange = (page: Page) => Promise<void>;

/** One print step: its check of a printed PDF and the error when it does not settle. */
export type PrintStep = {
  /** Undefined when the PDF prints what it should, or the change to make before the next print. */
  check(pdf: PdfDocument): Promise<PageChange | undefined>;
  /** The error when the step still has a change after the last pass. */
  unsettled(passes: number): Error;
};

/**
 * Prints at most this many times. Two passes settle a usual document; a third
 * covers a change that moves the text after it.
 */
const MAX_PASSES = 4;

type PdfOptions = NonNullable<Parameters<Page["pdf"]>[0]>;

/** Prints the page until every step accepts the PDF; returns that PDF. */
export async function printSettled(page: Page, options: PdfOptions, steps: readonly PrintStep[]): Promise<Buffer> {
  let pdf = await page.pdf(options);
  if (steps.length === 0) return pdf;
  for (let pass = 1; ; pass++) {
    const document = await getDocumentProxy(new Uint8Array(pdf));
    let changes: (PageChange | undefined)[];
    try {
      changes = await Promise.all(steps.map((step) => step.check(document)));
    } finally {
      await document.loadingTask.destroy();
    }
    const pending = steps.flatMap((step, i) => (changes[i] === undefined ? [] : [{ step, change: changes[i] }]));
    if (pending.length === 0) return pdf;
    if (pass === MAX_PASSES) throw pending[0]!.step.unsettled(MAX_PASSES);
    for (const { change } of pending) await change!(page);
    pdf = await page.pdf(options);
  }
}

/** The page (1-based) of each named destination; Chrome writes one for each id that a link points to. */
export async function destinationPages(pdf: PdfDocument, ids: readonly string[], missing: (id: string) => Error): Promise<number[]> {
  return Promise.all(
    ids.map(async (id) => {
      const ref = (await pdf.getDestination(id))?.[0];
      if (ref === undefined || ref === null || typeof ref !== "object") throw missing(id);
      return (await pdf.getPageIndex(ref)) + 1;
    }),
  );
}
