import type { Page } from "playwright";
import { PAGE_SLOT_ATTRIBUTE } from "./components/contents";
import { FolioError } from "./errors";
import { destinationPages, type PrintStep } from "./print-steps";

// D9: Chrome cannot print the page number of a contents entry, so folio prints
// the page, reads where each heading landed in that PDF, writes the numbers
// into the page, and prints again (src/print-steps.ts). A pass is accepted
// only when every number it printed equals the page of its heading in that
// same PDF, so the contents list, which takes space itself, is always
// measured in the final layout.

/** The page numbers of a contents list did not settle (D9 proof, ticket #20). */
export class ContentsPagesError extends FolioError {
  constructor(reason: string) {
    super(`contents: ${reason}`);
  }
}

const SELECTOR = `[${PAGE_SLOT_ATTRIBUTE}]`;

/**
 * The contents step of a page, or undefined when the page holds no contents
 * list. Each entry must show the page (1-based) of its heading in the PDF it
 * is printed in.
 */
export async function contentsPagesStep(page: Page): Promise<PrintStep | undefined> {
  // Stryker disable next-line all: the $$eval function runs in Chrome, which lacks Stryker's mutant switch.
  const ids = await page.$$eval(SELECTOR, (slots, name) => slots.map((slot) => slot.getAttribute(name) ?? ""), PAGE_SLOT_ATTRIBUTE);
  if (ids.length === 0) return undefined;
  return {
    async check(pdf) {
      // Stryker disable next-line all: the $$eval function runs in Chrome, which lacks Stryker's mutant switch.
      const printed = await page.$$eval(SELECTOR, (slots) => slots.map((slot) => slot.textContent ?? ""));
      const measured = await destinationPages(pdf, ids, (id) => new ContentsPagesError(`no page found for heading "${id}" in the printed PDF`));
      if (measured.every((n, i) => String(n) === printed[i])) return undefined;
      // Stryker disable next-line all: the $$eval function runs in Chrome, which lacks Stryker's mutant switch.
      return (p) => p.$$eval(SELECTOR, (slots, numbers) => slots.forEach((slot, i) => (slot.textContent = String(numbers[i]))), measured);
    },
    unsettled: (passes) => new ContentsPagesError(`the page numbers did not settle after ${passes} passes`),
  };
}
