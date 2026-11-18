import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { blockRequests } from "./offline-page";

// The parts of the page's DOM that the drawing code below uses. The project
// compiles without the DOM library, and this code runs in Chrome.
type Canvas = { width: number; height: number; toDataURL(type: "image/png"): string };
type BrowserGlobals = { document: { createElement(tag: "canvas"): Canvas } };
type PdfJs = typeof import("unpdf/pdfjs");

// T7: the agent looks at every page image after a build. The pages of the
// printed PDF are drawn by pdf.js (from the unpdf package) on a canvas in the
// same headless Chrome that prints the PDF, so no host tool is needed.

/** Page image resolution: 150 dots per inch. A4 gives 1240 x 1754 pixels. */
export const PAGE_IMAGE_DPI = 150;
const PT_PER_INCH = 72;

// pdf.js and the modules it loads, served to the page from a made-up origin.
const ORIGIN = "http://folio.invalid";
const PDFJS_DIR = dirname(fileURLToPath(import.meta.resolve("unpdf/pdfjs")));

/**
 * The file name of page n of total: <name>-page-<n>.png, with n padded to the
 * digit count of total so that the names sort in page order.
 */
export function pageImageName(name: string, n: number, total: number): string {
  return `${name}-page-${String(n).padStart(String(total).length, "0")}.png`;
}

/** Writes one PNG per page of a PDF into dir, in page order, and returns their paths. */
export async function writePageImages(pdfPath: string, dir: string, name: string): Promise<string[]> {
  const pdf = readFileSync(pdfPath);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    // Only the page, the PDF and the pdf.js modules load, all from ORIGIN.
    const checkRequests = await blockRequests(page, (url) => url.startsWith(`${ORIGIN}/`));
    await page.route(`${ORIGIN}/**`, (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/") return route.fulfill({ contentType: "text/html", body: "<!doctype html><html><body></body></html>" });
      if (path === "/document.pdf") return route.fulfill({ contentType: "application/pdf", body: pdf });
      const module = path.slice(1);
      if (!/^[\w.-]+\.mjs$/.test(module)) return route.fulfill({ status: 404 });
      return route.fulfill({ contentType: "text/javascript", path: join(PDFJS_DIR, module) });
    });
    await page.goto(`${ORIGIN}/`);
    // Stryker disable all: this function runs in Chrome, which lacks Stryker's mutant switch.
    const images = await page.evaluate(async ({ scale, pdfjsUrl }) => {
      const { document } = globalThis as unknown as BrowserGlobals;
      const pdfjs: PdfJs = await import(pdfjsUrl);
      const data = new Uint8Array(await (await fetch("/document.pdf")).arrayBuffer());
      const doc = await pdfjs.getDocument({ data }).promise;
      const pngs: string[] = [];
      for (let n = 1; n <= doc.numPages; n++) {
        const pdfPage = await doc.getPage(n);
        const viewport = pdfPage.getViewport({ scale });
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        // #126: the print intent draws the whole page in one run. The default
        // display intent pauses after each 15 ms slice until the next
        // animation frame, and Chrome draws the canvas a little differently
        // when a frame falls inside the run: the same PDF gave other pixels
        // from run to run on a loaded host.
        // pdf.js types its canvas as a DOM canvas element; this one is.
        await pdfPage.render({ canvas: canvas as unknown as Parameters<typeof pdfPage.render>[0]["canvas"], viewport, intent: "print" }).promise;
        pngs.push(canvas.toDataURL("image/png").split(",")[1] ?? "");
      }
      return pngs;
    }, { scale: PAGE_IMAGE_DPI / PT_PER_INCH, pdfjsUrl: "/pdfjs.mjs" });
    // Stryker restore all
    checkRequests();
    return images.map((base64, i) => {
      const path = join(dir, pageImageName(name, i + 1, images.length));
      writeFileSync(path, Buffer.from(base64, "base64"));
      return path;
    });
  } finally {
    await browser.close();
  }
}
