import { chromium } from "playwright";

/**
 * Prints an HTML page to PDF with the headless Chrome build that the exact
 * Playwright version in package.json pins (D8).
 */
export async function printPdf(html: string, pdfPath: string): Promise<void> {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: "load" });
    // The CSS @page rule sets the page size and margins.
    await page.pdf({ path: pdfPath, preferCSSPageSize: true, printBackground: true });
  } finally {
    await browser.close();
  }
}
