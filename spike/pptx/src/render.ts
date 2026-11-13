// Chrome render: each <section class="slide"> of an HTML deck to one PNG.
// Usage: bun src/render.ts <outDir> <deck.html>...   writes <outDir>/<deck>-<n>.png
import { basename, join, resolve } from "node:path";
import { mkdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { STAGE } from "./regions";

export async function renderHtml(htmlPath: string, outDir: string): Promise<string[]> {
  await mkdir(outDir, { recursive: true });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: STAGE.w, height: STAGE.h }, deviceScaleFactor: 1 });
    await page.goto(pathToFileURL(resolve(htmlPath)).href);
    await page.evaluate(() => document.fonts.ready);
    const slides = await page.locator("section.slide").all();
    const out: string[] = [];
    for (const [i, slide] of slides.entries()) {
      const path = join(outDir, `${basename(htmlPath, ".html")}-${i + 1}.png`);
      await slide.screenshot({ path });
      out.push(path);
    }
    return out;
  } finally {
    await browser.close();
  }
}

if (import.meta.main) {
  const [outDir, ...htmlFiles] = Bun.argv.slice(2);
  if (!outDir || htmlFiles.length === 0) {
    console.error("usage: bun src/render.ts <outDir> <deck.html>...");
    process.exit(2);
  }
  for (const html of htmlFiles) for (const p of await renderHtml(html, outDir)) console.log(`wrote ${p}`);
}
