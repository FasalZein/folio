import { writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { contentsPagesStep } from "./contents-pages";
import { measureShownColours, type ShownColours } from "./contrast";
import type { DocumentType } from "./document-types";
import { loadDocument } from "./offline-page";
import { printSettled, type PrintStep } from "./print-steps";
import { runningHeaderStep } from "./running-header";
import type { Style } from "./style";

/** The width print lays the page out at: the page inside its margins, or the whole slide (as in measureLayout, src/fixed-pages.ts). */
function contentWidth(type: DocumentType, style: Style): string {
  const { widthMm } = type.pageSize;
  return type.name === "deck" ? `${widthMm}mm` : `calc(${widthMm}mm - ${style.roles["page-margin-left"]} - ${style.roles["page-margin-right"]})`;
}

/**
 * Prints an HTML page to PDF with the headless Chrome build that the exact
 * Playwright version in package.json pins (D8). Returns the colour pairs
 * that the printed page shows, for the contrast build check (T3).
 */
export async function printPdf(html: string, pdfPath: string, type: DocumentType, style: Style): Promise<ShownColours[]> {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const checkRequests = await loadDocument(page, html);
    const steps = [await contentsPagesStep(page), await runningHeaderStep(page, type.furniture["running-header"] !== undefined)].filter((s): s is PrintStep => s !== undefined);
    // The CSS @page rule sets the page size and margins. D8: Chrome writes a
    // bookmark per heading (outline); it does so only in a tagged PDF.
    const pdf = await printSettled(page, { preferCSSPageSize: true, printBackground: true, tagged: true, outline: true }, steps);
    checkRequests();
    writeFileSync(pdfPath, pdf);
    return await measureShownColours(page, contentWidth(type, style));
  } finally {
    await browser.close();
  }
}
