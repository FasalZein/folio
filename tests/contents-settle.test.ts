// D9 (ticket #20): folio prints a report, reads the page of each contents
// entry's heading, writes the numbers in, and prints again, at most four
// times (src/print-steps.ts). A contents list whose numbers still change
// after the last pass fails the build with a clear error.
//
// This test runs at the module seam, not at the command seam (T1), on
// purpose. A written number can only make the contents list longer, so it
// can only move the headings after it later, never back: a source settles
// unless every pass moves a heading across a page break, which depends on
// where Chrome breaks each line, and no fixture keeps that across Chrome or
// font changes. Raw HTML is rejected (D15), so a source cannot hold a page
// that moves a heading back. This test loads such a page straight into
// headless Chrome: a script moves the heading to the other page each time
// the build writes its number, so the number never matches.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser } from "playwright";
import { PAGE_SLOT_ATTRIBUTE } from "../src/components/contents";
import { ContentsPagesError, contentsPagesStep } from "../src/contents-pages";
import { printSettled } from "../src/print-steps";

const PRINT_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load
/** The pass limit of src/print-steps.ts, from its comment: two passes settle a usual document, four at most. */
const PASS_LIMIT = 4;

// One contents entry for the heading "harbour". Each time the slot text
// changes, the spacer before the heading turns on or off, so the heading
// moves between page 1 and page 2.
const FLIPPING_PAGE = `<!doctype html>
<html><head><style>@page { size: A4; margin: 20mm; } .spacer { height: 400mm; }</style></head>
<body>
<nav><a href="#harbour">Harbour <span ${PAGE_SLOT_ATTRIBUTE}="harbour"></span></a></nav>
<div id="spacer"></div>
<h1 id="harbour">Harbour</h1>
<script>
  const slot = document.querySelector("[${PAGE_SLOT_ATTRIBUTE}]");
  new MutationObserver(() => document.getElementById("spacer").classList.toggle("spacer")).observe(slot, { childList: true, characterData: true, subtree: true });
</script>
</body></html>`;

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser.close();
});

test(
  "a contents list whose page numbers do not settle within the pass limit fails with a clear error",
  async () => {
    const page = await browser.newPage();
    try {
      await page.setContent(FLIPPING_PAGE);
      let prints = 0;
      const pdf = page.pdf.bind(page);
      page.pdf = async (options) => {
        prints++;
        return pdf(options);
      };
      const step = await contentsPagesStep(page);
      expect(step).toBeDefined();

      const error = await printSettled(page, { preferCSSPageSize: true }, [step!]).then(
        () => undefined,
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(ContentsPagesError);
      expect((error as Error).message).toBe(`contents: the page numbers did not settle after ${PASS_LIMIT} passes`);
      // The build stops at the limit: one print per pass, no more.
      expect(prints).toBe(PASS_LIMIT);
    } finally {
      await page.close();
    }
  },
  PRINT_TIMEOUT_MS,
);
