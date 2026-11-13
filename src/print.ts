import { writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { printWithContentsPages } from "./contents-pages";

/**
 * Prints an HTML page to PDF with the headless Chrome build that the exact
 * Playwright version in package.json pins (D8).
 */
export async function printPdf(html: string, pdfPath: string): Promise<void> {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: "load" });
    // The CSS @page rule sets the page size and margins. D8: Chrome writes a
    // bookmark per heading (outline); it does so only in a tagged PDF.
    const pdf = await printWithContentsPages(page, { preferCSSPageSize: true, printBackground: true, tagged: true, outline: true });
    writeFileSync(pdfPath, pdf);
  } finally {
    await browser.close();
  }
}
