import type { Page } from "playwright";
import { getDocumentProxy } from "unpdf";
import { PAGE_SLOT_ATTRIBUTE } from "./components/contents";
import { FolioError } from "./errors";

// D9: Chrome cannot print the page number of a contents entry, so folio prints
// the page, reads where each heading landed in that PDF, writes the numbers
// into the page, and prints again. A pass is accepted only when every number
// it printed equals the page of its heading in that same PDF, so the contents
// list, which takes space itself, is always measured in the final layout.

/**
 * Prints at most this many times. Two passes settle a usual document; a third
 * covers a number that grows a digit and moves the text after it.
 */
const MAX_PASSES = 4;

/** The page numbers of a contents list did not settle (D9 proof, ticket #20). */
export class ContentsPagesError extends FolioError {
  constructor(reason: string) {
    super(`contents: ${reason}`);
  }
}

type PdfOptions = NonNullable<Parameters<Page["pdf"]>[0]>;

/**
 * Prints the page to PDF. When the page holds a contents list, prints again
 * until each entry shows the page (1-based) of its heading in the PDF it is
 * printed in. Returns that PDF.
 */
export async function printWithContentsPages(page: Page, options: PdfOptions): Promise<Buffer> {
  const selector = `[${PAGE_SLOT_ATTRIBUTE}]`;
  const ids = await page.$$eval(selector, (slots, name) => slots.map((slot) => slot.getAttribute(name) ?? ""), PAGE_SLOT_ATTRIBUTE);
  let pdf = await page.pdf(options);
  if (ids.length === 0) return pdf;

  for (let pass = 1; pass <= MAX_PASSES; pass++) {
    const printed = await page.$$eval(selector, (slots) => slots.map((slot) => slot.textContent ?? ""));
    const measured = await headingPages(pdf, ids);
    if (measured.every((n, i) => String(n) === printed[i])) return pdf;
    if (pass === MAX_PASSES) break;
    await page.$$eval(selector, (slots, numbers) => slots.forEach((slot, i) => (slot.textContent = String(numbers[i]))), measured);
    pdf = await page.pdf(options);
  }
  throw new ContentsPagesError(`the page numbers did not settle after ${MAX_PASSES} passes`);
}

/**
 * The page (1-based) of each heading id in a PDF. Chrome writes a named
 * destination for each id that a link in the page points to; every contents
 * entry is such a link.
 */
async function headingPages(pdfBytes: Buffer, ids: string[]): Promise<number[]> {
  const pdf = await getDocumentProxy(new Uint8Array(pdfBytes));
  return Promise.all(
    ids.map(async (id) => {
      const ref = (await pdf.getDestination(id))?.[0];
      if (ref === undefined || ref === null || typeof ref !== "object") throw new ContentsPagesError(`no page found for heading "${id}" in the printed PDF`);
      return (await pdf.getPageIndex(ref)) + 1;
    }),
  );
}
