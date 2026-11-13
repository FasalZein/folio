import type { Page } from "playwright";
import { SECTION_ATTRIBUTE } from "./contents";
import { FolioError } from "./errors";
import { cssString, SECTION_COUNTER_STYLE } from "./furniture";
import { destinationPages, type PdfDocument, type PrintStep } from "./print-steps";

// Ticket #21 (D9, D23): Chrome has no string-set, so a page margin box cannot
// show the title of the current section. The running header margin box shows
// counter(page) in the counter style SECTION_COUNTER_STYLE. This step defines
// that counter style with one symbol per page: the title that page shows.
// It reads where each section heading landed in the printed PDF, writes the
// counter style, and prints again. A PDF is accepted only when the text in
// the top margin of every page is the title that page must show.
//
// What a page shows (as the CSS GCPM default, string(name, first)): the title
// of the first section that starts on the page; on a page where no section
// starts, the title of the last section that started before it; on a page
// before the first section, nothing.

/** The header did not show the right section title (D9 proof, ticket #21). */
export class RunningHeaderError extends FolioError {
  constructor(reason: string) {
    super(`running header: ${reason}`);
  }
}

const PROBE_ID = "folio-margin-top-probe";
const PT_PER_CSS_PX = 0.75;

/** The title each page (index 0 is page 1) must show, from the page of each section heading. */
export function headerTitles(pageCount: number, sections: readonly { title: string; page: number }[]): string[] {
  const titles: string[] = [];
  let current = "";
  for (let n = 1; n <= pageCount; n++) {
    const starting = sections.filter((s) => s.page === n);
    if (starting.length > 0) current = starting[starting.length - 1]!.title;
    titles.push(starting[0]?.title ?? current);
  }
  return titles;
}

/** The counter style that prints title i for page i + 1, and nothing for any page past the list. */
function counterStyle(titles: readonly string[]): string {
  const none = `${SECTION_COUNTER_STYLE}-none`;
  const symbols = titles.length === 0 ? '""' : titles.map(cssString).join(" ");
  return `@counter-style ${SECTION_COUNTER_STYLE} { system: fixed; symbols: ${symbols}; fallback: ${none}; }
@counter-style ${none} { system: cyclic; symbols: ""; }`;
}

// The PDF reader adds a space between letters that the label role spaces out
// (letter spacing): "Tide Tables" reads as "T i d e T a b l e s". So a header
// and a title are compared by their letters only.
const letters = (text: string) => text.replace(/\s+/g, "");

/** The text in the top page margin of every page of a PDF. */
async function printedHeaders(pdf: PdfDocument, marginTopPt: number): Promise<string[]> {
  const headers: string[] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const [, y0 = 0, , y1 = 0] = page.view;
    const top = y1 - y0 - marginTopPt;
    const { items } = await page.getTextContent();
    const text = items.flatMap((item) => ("str" in item && item.transform[5] > top ? [item.str] : [])).join("");
    headers.push(letters(text));
  }
  return headers;
}

/**
 * The running header step of a page, or undefined when the page carries no
 * running header. Before the first print it adds a hidden link to each
 * section heading, so that Chrome writes a named destination for it, and a
 * counter style that prints nothing.
 */
export async function runningHeaderStep(page: Page, enabled: boolean): Promise<PrintStep | undefined> {
  if (!enabled) return undefined;
  // Stryker disable next-line all: the $$eval function runs in Chrome, which lacks Stryker's mutant switch.
  const sections = await page.$$eval(`[${SECTION_ATTRIBUTE}]`, (headings, name) => headings.map((h) => ({ id: h.id, title: h.getAttribute(name) ?? "" })), SECTION_ATTRIBUTE);
  const links = sections.map((s) => `<a href="#${s.id}"></a>`).join("");
  // The section ids are "section-n" (src/contents.ts), safe inside an attribute.
  // Stryker disable all: the $eval functions run in Chrome, which lacks Stryker's mutant switch.
  await page.$eval("body", (body, html) => body.insertAdjacentHTML("beforeend", html), `<div hidden>${links}</div><div id="${PROBE_ID}" style="height: var(--page-margin-top)"></div>`);
  const marginTopPx = await page.$eval(`#${PROBE_ID}`, (probe) => {
    const height = probe.getBoundingClientRect().height;
    probe.remove();
    return height;
  });
  // Stryker restore all
  const style = await page.addStyleTag({ content: counterStyle([]) });
  const marginTopPt = marginTopPx * PT_PER_CSS_PX;
  return {
    async check(pdf) {
      const pages = await destinationPages(pdf, sections.map((s) => s.id), (id) => new RunningHeaderError(`no page found for heading "${id}" in the printed PDF`));
      const titles = headerTitles(pdf.numPages, sections.map((s, i) => ({ title: s.title, page: pages[i]! })));
      const printed = await printedHeaders(pdf, marginTopPt);
      if (titles.every((title, i) => letters(title) === printed[i])) return undefined;
      const css = counterStyle(titles);
      // Stryker disable next-line all: the evaluate function runs in Chrome, which lacks Stryker's mutant switch.
      return () => style.evaluate((element, text) => void (element.textContent = text), css);
    },
    unsettled: (passes) => new RunningHeaderError(`the page headers did not show their section titles after ${passes} passes`),
  };
}
