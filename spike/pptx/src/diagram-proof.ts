// Diagram proof images (folio #5): for each style, slide 7 as LibreOffice renders the .pptx next to
// Pele's own SVG, themed with the same role values and placed on the same frame of the same stage.
// Writes <out>/<style>-slide7-vs-pele.png, <style>-slide7.png, <style>-pele.png, <style>-pele.svg and
// unmapped.md (the SVG features the converter reported). Needs soffice and pdftoppm on PATH.
// Usage: bun src/diagram-proof.ts [--out dir] [style ...]
import { mkdtempSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { allStyleNames, buildStyle, DIAGRAM_SOURCE, diagramFor } from "./build";
import { themePeleSvg } from "./diagram";
import { DATA_FRAMES, STAGE } from "./regions";
import { loadStyle } from "./style";

const DIAGRAM_SLIDE = 7;
const b64 = (bytes: Uint8Array | ArrayBuffer) => Buffer.from(bytes as ArrayBuffer).toString("base64");

function run(cmd: string[]) {
  const r = Bun.spawnSync(cmd, { stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`${cmd.join(" ")} exited ${r.exitCode}: ${r.stderr.toString()}`);
}

const args = Bun.argv.slice(2);
const outAt = args.indexOf("--out");
const outDir = outAt >= 0 ? args.splice(outAt, 2)[1]! : "out/diagram-proof";
const names = args.length ? args : allStyleNames();
await mkdir(outDir, { recursive: true });
const work = mkdtempSync(join(tmpdir(), "folio-diagram-proof-"));
const unmappedLines: string[] = [`# SVG features the converter could not map`, ``, `Source: ${DIAGRAM_SOURCE}. One list per style; the converter reports each feature it meets.`, ``];
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: STAGE.w, height: STAGE.h }, deviceScaleFactor: 1 });
  for (const name of names) {
    const style = await loadStyle(join("styles", `${name}.json`));
    const { pptx } = await buildStyle(name, work);
    // LibreOffice: the .pptx to PDF, then page 7 to a stage-sized PNG.
    run(["soffice", `-env:UserInstallation=file://${work}/profile`, "--headless", "--convert-to", "pdf", "--outdir", work, pptx]);
    const slidePng = join(outDir, `${name}-slide${DIAGRAM_SLIDE}`);
    run(["pdftoppm", "-png", "-singlefile", "-f", String(DIAGRAM_SLIDE), "-l", String(DIAGRAM_SLIDE), "-scale-to-x", String(STAGE.w), "-scale-to-y", String(STAGE.h), join(work, `${name}.pdf`), slidePng]);

    // Pele: the themed SVG at the converter's scale, centred in the diagram frame on the paper colour.
    const { svg, scale, unmapped } = await diagramFor(style);
    const themed = themePeleSvg(svg, style);
    await Bun.write(join(outDir, `${name}-pele.svg`), themed);
    const font = style.fonts[style.diagram.font];
    const fontData = b64(await Bun.file(style.fontFiles[style.diagram.font]).arrayBuffer());
    const f = DATA_FRAMES.dataDiagram;
    await page.setContent(`<style>@font-face{font-family:"${font}";src:url(data:font/ttf;base64,${fontData})}
      html,body{margin:0;background:#${style.colours.paper}}
      .frame{position:absolute;left:${f.x}px;top:${f.y}px;width:${f.w}px;height:${f.h}px;display:flex;align-items:center;justify-content:center}
      .frame svg{transform:scale(${scale});flex:none}</style><div class="frame">${themed}</div>`);
    await page.evaluate(() => document.fonts.ready);
    const pelePng = join(outDir, `${name}-pele.png`);
    await page.screenshot({ path: pelePng });

    // Side by side: LibreOffice slide 7 (left), Pele SVG (right).
    const slideData = b64(await Bun.file(`${slidePng}.png`).arrayBuffer());
    const peleData = b64(await Bun.file(pelePng).arrayBuffer());
    await page.setViewportSize({ width: STAGE.w * 2, height: STAGE.h });
    await page.setContent(`<style>html,body{margin:0;display:flex;background:#888}img{display:block;width:${STAGE.w}px;height:${STAGE.h}px}</style><img src="data:image/png;base64,${slideData}"><img src="data:image/png;base64,${peleData}">`);
    await page.screenshot({ path: join(outDir, `${name}-slide${DIAGRAM_SLIDE}-vs-pele.png`) });
    await page.setViewportSize({ width: STAGE.w, height: STAGE.h });

    unmappedLines.push(`## ${name} (scale ${scale.toFixed(3)} stage px per SVG unit)`, ``, ...unmapped.map((u) => `- ${u}`), ``);
    console.log(`wrote ${join(outDir, `${name}-slide${DIAGRAM_SLIDE}-vs-pele.png`)}`);
  }
} finally {
  await browser.close();
}
await Bun.write(join(outDir, "unmapped.md"), unmappedLines.join("\n"));
console.log(`wrote ${join(outDir, "unmapped.md")}`);
