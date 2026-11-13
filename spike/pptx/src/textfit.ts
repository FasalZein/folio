// Text fit report (folio #3, spike). One row per text box: the line count in the Chrome render and
// the line count expected in PowerPoint, plus LibreOffice's line count when it rendered with the
// style fonts, and a side by side image per slide when a .pptx render tool is installed.
// Usage: bun src/textfit.ts [--out dir] [--powerpoint]   (default out/textfit) writes <dir>/report.md and <dir>/side-by-side/*.png
// --powerpoint (folio #6): also has Microsoft PowerPoint save each .pptx as PDF (src/powerpoint.ts) and
// counts its lines the same way as LibreOffice's. Without it, or where PowerPoint cannot be driven,
// the observed PowerPoint column says "not observed" and why.
//
// The PowerPoint line count never comes from Chrome (D11). It reads the text, font size, line
// spacing, box width, insets and theme font of each placeholder back from the written .pptx, and
// wraps the text with the advance widths of the real font file (pptx-ts/measure).
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { strFromU8, unzipSync } from "fflate";
import { DOMParser, type Document, type Element } from "@xmldom/xmldom";
import { chromium, type Page } from "playwright";
import { buildFitParagraphs, FontMetricsRegistry, makeRegistryResolver, measureLayout, parseFontMetrics, WIDTH_SAFETY_FACTOR, type FontMetrics } from "pptx-ts/measure";
import { allStyleNames, buildStyle } from "./build";
import { loadContent } from "./content";
import { powerpointPdfs, type PptFile } from "./powerpoint";
import { LAYOUTS, STAGE, type TextRegion } from "./regions";
import { loadStyle, type Style } from "./style";

const NS = { a: "http://schemas.openxmlformats.org/drawingml/2006/main", p: "http://schemas.openxmlformats.org/presentationml/2006/main" };
const EMU_PER_POINT = 12700;
const HUNDREDTHS = 100;
const PDF_POINTS_PER_STAGE_PX = 0.5; // the PDF page is the slide: 960 by 540 pt for the 1920 by 1080 stage
const LINE_TOLERANCE_PX = 2; // pdftotext and Chrome report line boxes with sub-pixel jitter
const SOFFICE_PATHS = ["/opt/homebrew/bin/soffice", "/usr/local/bin/soffice", "/Applications/LibreOffice.app/Contents/MacOS/soffice"];
const LABEL_BAR_PX = 60;
const PDF_WIDTH_UNITS = 1000; // PDF /Widths are in 1/1000 em
const WIDTH_TOLERANCE = 1; // PDF writers round each width to a whole unit
const ASCII = { first: 32, last: 126 }; // MacRoman and WinAnsi agree on these codes
// Where PowerPoint for Mac keeps the Microsoft cloud fonts it downloads (one folder per family).
const OFFICE_CLOUD_FONTS = join(homedir(), "Library/Group Containers/UBF8T346G9.Office/FontCache/4/CloudFonts");
const FONT_DIRS = [join(homedir(), "Library/Fonts"), "/Library/Fonts"];

interface Row {
  style: string; slide: number; layout: string; region: string;
  font: string; sizePt: number; lineSpacingPt: number; widthPt: number; autofitOff: boolean;
  chrome: number; powerpoint: number; conservative: number; libreoffice: number | null; observed: number | null;
}

const all = (n: Document | Element, ns: string, tag: string): Element[] => Array.from(n.getElementsByTagNameNS(ns, tag));
const first = (n: Document | Element, ns: string, tag: string): Element | undefined => all(n, ns, tag)[0];
const run = (cmd: string[]) => {
  const r = Bun.spawnSync(cmd, { stdout: "pipe", stderr: "pipe" });
  return { ok: r.exitCode === 0, out: r.stdout.toString(), err: r.stderr.toString() };
};
const which = (tool: string) => run(["which", tool]).ok;

// ---- PowerPoint: read the placeholder text settings back from the package, wrap with font metrics.

interface PptxBox { region: string; text: string; font: "heading" | "body"; sizePt: number; lineSpacingPt: number; widthPt: number; autofitOff: boolean }

function pptxBoxes(pkg: Record<string, Uint8Array>, slideNo: number, regions: readonly TextRegion[]): PptxBox[] {
  const doc = new DOMParser().parseFromString(strFromU8(pkg[`ppt/slides/slide${slideNo}.xml`]!), "text/xml");
  const shapes = all(doc, NS.p, "sp");
  return regions.map((r) => {
    const sp = shapes.find((s) => first(s, NS.p, "cNvPr")?.getAttribute("name") === r.name);
    if (!sp) throw new Error(`slide ${slideNo}: no shape for region ${r.name}`);
    const bodyPr = first(sp, NS.a, "bodyPr")!;
    const rPr = first(sp, NS.a, "rPr")!;
    const spcPts = first(first(sp, NS.a, "lnSpc")!, NS.a, "spcPts")!;
    const inset = (side: string) => Number(bodyPr.getAttribute(side) ?? 91440) / EMU_PER_POINT; // 91440 EMU: the DrawingML default inset
    const cx = Number(first(sp, NS.a, "ext")!.getAttribute("cx")) / EMU_PER_POINT;
    const face = first(rPr, NS.a, "latin")!.getAttribute("typeface");
    return {
      region: r.name,
      text: all(sp, NS.a, "t").map((t) => t.textContent ?? "").join(""),
      font: face === "+mj-lt" ? "heading" : "body",
      sizePt: Number(rPr.getAttribute("sz")) / HUNDREDTHS,
      lineSpacingPt: Number(spcPts.getAttribute("val")) / HUNDREDTHS,
      widthPt: cx - inset("lIns") - inset("rIns"),
      autofitOff: !!first(bodyPr, NS.a, "noAutofit"),
    };
  });
}

async function fontRegistry(style: Style) {
  const registry = new FontMetricsRegistry();
  for (const role of ["heading", "body"] as const) {
    registry.set(style.fonts[role], await parseFontMetrics(new Uint8Array(await Bun.file(style.fontFiles[role]).arrayBuffer())));
  }
  const approximated = new Set<string>();
  const byRole = { heading: registry.get(style.fonts.heading)!, body: registry.get(style.fonts.body)! };
  return { resolve: makeRegistryResolver(registry, (f) => approximated.add(f)), approximated, byRole };
}

function powerpointLines(box: PptxBox, family: string, resolveMetrics: ReturnType<typeof makeRegistryResolver>, widthSafety: number): number {
  const paragraphs = buildFitParagraphs([{ text: box.text }], { fontFace: family, fontSize: box.sizePt, lineSpacing: box.lineSpacingPt });
  if (!paragraphs) throw new Error(`cannot build paragraphs for ${box.region}`);
  const layout = measureLayout(paragraphs, box.widthPt, resolveMetrics, 100, 0, widthSafety);
  if (!layout) throw new Error(`cannot measure ${box.region} in ${family}`);
  return layout.lineCount;
}

// ---- Chrome: count the line boxes of each region's text in the real layout.

async function chromeLines(page: Page, htmlPath: string, pngDir: string, style: string): Promise<{ counts: Record<string, number>[]; pngs: string[] }> {
  await page.goto(pathToFileURL(resolve(htmlPath)).href);
  await page.evaluate(() => document.fonts.ready);
  const counts = await page.evaluate((tol) => Array.from(document.querySelectorAll("section.slide")).map((sec) => {
    const out: Record<string, number> = {};
    for (const div of Array.from(sec.querySelectorAll("div.region:not(.picture)")) as HTMLElement[]) {
      const range = document.createRange();
      range.selectNodeContents(div);
      const tops: number[] = [];
      for (const r of Array.from(range.getClientRects())) if (r.width > 0 && !tops.some((t) => Math.abs(t - r.top) <= tol)) tops.push(r.top);
      out[div.dataset.region!] = tops.length;
    }
    return out;
  }), LINE_TOLERANCE_PX);
  const pngs: string[] = [];
  for (const [i, sec] of (await page.locator("section.slide").all()).entries()) {
    const path = join(pngDir, `${style}-chrome-${i + 1}.png`);
    await sec.screenshot({ path });
    pngs.push(path);
  }
  return { counts, pngs };
}

// ---- PDF of a .pptx render (LibreOffice or PowerPoint): which fonts it used, text lines per region.

/** One font of the PDF; `family` is the style font it is, or null for a substitute. */
interface PdfFont { name: string; family: string | null; by: "name" | "glyph widths" | null }
interface PdfResult { fonts: PdfFont[]; contentFonts: PdfFont[]; rightFonts: boolean; counts: Record<string, number>[]; pngs: string[] }

// pdffonts rows: "<subset tag>+<PostScript name>  <type> ..."; keep the PostScript names.
const pdffonts = (pdf: string, lastPage?: number) =>
  [...new Set(run(["pdffonts", ...(lastPage ? ["-f", "1", "-l", String(lastPage)] : []), pdf]).out.split("\n").slice(2).map((l) => l.split(/\s+/)[0]!).filter(Boolean))];

// PowerPoint for Mac writes an embedded font under a number ("AAAAAC+2"), so a name that is no style
// font is matched by its /Widths: every printable ASCII width must equal the style font's advance.
async function identifyFonts(pdf: string, tagged: string[], style: Style, metrics: Record<"heading" | "body", FontMetrics>): Promise<PdfFont[]> {
  const raw = Buffer.from(await Bun.file(pdf).arrayBuffer()).toString("latin1");
  return tagged.map((t) => {
    const name = t.replace(/^[A-Z]{6}\+/, "");
    for (const role of ["heading", "body"] as const) if (name.startsWith(style.fonts[role].replace(/ /g, ""))) return { name, family: style.fonts[role], by: "name" };
    const dict = raw.match(new RegExp(`/BaseFont /${t.replace("+", "\\+")}[^>]*?/FirstChar (\\d+)[^>]*?/Widths \\[([^\\]]*)\\]`));
    if (dict) {
      const firstChar = Number(dict[1]);
      const widths = dict[2]!.trim().split(/\s+/).map(Number);
      for (const role of ["heading", "body"] as const) {
        const used = widths.map((w, k) => [firstChar + k, w] as const).filter(([c, w]) => w > 0 && c >= ASCII.first && c <= ASCII.last);
        const fits = used.length > 0 && used.every(([c, w]) => Math.abs(metrics[role].advanceWidthPt(String.fromCharCode(c), PDF_WIDTH_UNITS) - w) <= WIDTH_TOLERANCE);
        if (fits) return { name, family: style.fonts[role], by: "glyph widths" };
      }
    }
    return { name, family: null, by: null };
  });
}

async function readPdf(pdf: string, style: Style, slides: { layout: keyof typeof LAYOUTS }[], metrics: Record<"heading" | "body", FontMetrics>, pngPrefix: string): Promise<PdfResult> {
  const fonts = await identifyFonts(pdf, pdffonts(pdf), style, metrics);
  const contentNames = new Set(pdffonts(pdf, slides.length).map((t) => t.replace(/^[A-Z]{6}\+/, "")));
  const contentFonts = fonts.filter((f) => contentNames.has(f.name));
  // The content slides must use the two style fonts and nothing else.
  const rightFonts = contentFonts.every((f) => f.family) && [style.fonts.heading, style.fonts.body].every((w) => contentFonts.some((f) => f.family === w));

  // pdftotext -bbox-layout lists every text line with its box in PDF points (origin top left).
  const xml = run(["pdftotext", "-bbox-layout", pdf, "-"]).out;
  // Only the content slides: the table and chart slides (folio #4) that follow them are not in the report.
  const pages = xml.split("<page ").slice(1, slides.length + 1);
  const counts = pages.map((pageXml, i) => {
    const regions = LAYOUTS[slides[i]!.layout].filter((r): r is TextRegion => r.kind !== "picture");
    const tops: Record<string, number[]> = Object.fromEntries(regions.map((r) => [r.name, []]));
    for (const m of pageXml.matchAll(/<line xMin="([\d.]+)" yMin="([\d.]+)" xMax="[\d.]+" yMax="([\d.]+)"/g)) {
      // Glyph boxes can start above the region top (tall ascenders, tight line spacing), so a
      // line is placed by its vertical centre.
      const x = Number(m[1]) / PDF_POINTS_PER_STAGE_PX, y = (Number(m[2]) + Number(m[3])) / 2 / PDF_POINTS_PER_STAGE_PX;
      // The line belongs to the lowest region that starts above it in its column (text may overflow down).
      const owner = regions.filter((r) => x >= r.x - LINE_TOLERANCE_PX && x < r.x + r.w && y >= r.y).sort((a, b) => b.y - a.y)[0];
      if (owner && !tops[owner.name]!.some((t) => Math.abs(t - y) <= LINE_TOLERANCE_PX)) tops[owner.name]!.push(y);
    }
    return Object.fromEntries(Object.entries(tops).map(([k, v]) => [k, v.length]));
  });
  run(["pdftoppm", "-png", "-scale-to-x", String(STAGE.w), "-scale-to-y", String(STAGE.h), pdf, pngPrefix]);
  // pdftoppm numbers pages with the fewest digits that hold the page count (1..9 for this deck).
  const pngs = pages.map((_, i) => `${pngPrefix}-${i + 1}.png`);
  return { fonts, contentFonts, rightFonts, counts, pngs };
}

function libreOffice(soffice: string, pptx: string, style: Style, slides: { layout: keyof typeof LAYOUTS }[], metrics: Record<"heading" | "body", FontMetrics>, workDir: string): Promise<PdfResult> {
  const conv = run([soffice, `-env:UserInstallation=${pathToFileURL(join(workDir, "profile")).href}`, "--headless", "--convert-to", "pdf", "--outdir", workDir, pptx]);
  const pdf = join(workDir, `${style.name}.pdf`);
  if (!conv.ok || !existsSync(pdf)) throw new Error(`LibreOffice conversion failed: ${conv.err}`);
  return readPdf(pdf, style, slides, metrics, join(workDir, `${style.name}-libreoffice`));
}

/** Where PowerPoint can have found a font family on this Mac (a best guess from the file system). */
async function fontSource(family: string): Promise<string> {
  const key = family.replace(/ /g, "").toLowerCase();
  for (const dir of FONT_DIRS) {
    const hit = existsSync(dir) && (await readdir(dir)).find((f) => f.replace(/[ _-]/g, "").toLowerCase().startsWith(key));
    if (hit) return `installed (\`${join(dir, hit)}\`)`;
  }
  if (existsSync(join(OFFICE_CLOUD_FONTS, family))) return "Microsoft cloud font, downloaded by PowerPoint (Office font cache)";
  return "embedded in the .pptx (not installed, not in the Office cloud font cache)";
}

async function sideBySide(page: Page, chromePng: string, loPng: string, label: string, out: string, right = "LibreOffice (.pptx)") {
  const img = async (p: string) => `data:image/png;base64,${Buffer.from(await Bun.file(p).arrayBuffer()).toString("base64")}`;
  await page.setViewportSize({ width: STAGE.w * 2, height: STAGE.h + LABEL_BAR_PX });
  await page.setContent(`<body style="margin:0;font:28px sans-serif;background:#888">
    <div style="display:flex;height:${LABEL_BAR_PX}px;align-items:center"><div style="width:${STAGE.w}px;padding-left:16px">Chrome: ${label}</div><div style="padding-left:16px">${right}: ${label}</div></div>
    <div style="display:flex"><img src="${await img(chromePng)}" width="${STAGE.w}" height="${STAGE.h}"><img src="${await img(loPng)}" width="${STAGE.w}" height="${STAGE.h}"></div></body>`);
  await page.screenshot({ path: out });
}

// ---- Report

interface PptStyle { file: PptFile; pdf: PdfResult; sources: Record<string, string> }
type PptMeta = { observed: true; version: string; wasRunning: boolean; byStyle: Record<string, PptStyle> } | { observed: false; reason: string };
const fontList = (fonts: PdfFont[]) => [...new Set(fonts.map((f) => f.family ? (f.by === "name" ? f.name : `${f.family} (PDF name \`${f.name}\`, matched by glyph widths)`) : `**${f.name} (substitute)**`))].join(", ");

function report(rows: Row[], meta: { chrome: string; soffice: string | null; loVersion: string; fontsByStyle: Record<string, PdfResult | null>; images: string[]; ppt: PptMeta }): string {
  const diff = (r: Row) => r.chrome !== r.powerpoint;
  const diffObserved = (r: Row) => r.observed !== null && r.chrome !== r.observed;
  const ppt = meta.ppt;
  const styles = [...new Set(rows.map((r) => r.style))];
  const lines = [
    "# Text fit report: Chrome render and PowerPoint file (folio #3 spike)",
    "",
    `Generated by \`bun run textfit\` (src/textfit.ts) on ${new Date().toISOString()}. Chrome ${meta.chrome} (Playwright). ${rows.length} text boxes: ${styles.length} styles by 4 layouts.`,
    "",
    "## Method",
    "",
    "- **Both renderers.** Each text box has zero insets, left alignment, no bullets and a line height of 1.2 times the font size: `line-height` in pixels in the HTML, `a:lnSpc/a:spcPts` in points in the .pptx (D42). Each .pptx text body holds `a:noAutofit` (autofit off). Both theme fonts are embedded in the .pptx (all six are SIL OFL).",
    "- **Chrome line count.** The HTML deck is loaded in Chrome with the font files as `@font-face`. For each region box, a DOM Range over its text returns one rectangle per line fragment; the count is the number of distinct line tops.",
    `- **PowerPoint line count, observed (folio #6).** ${ppt.observed ? `Microsoft PowerPoint ${ppt.version} on macOS, driven through \`osascript\` (src/powerpoint.ts): it opened each .pptx, saved it as PDF and closed it without saving. The PDF is read the same way as LibreOffice's: \`pdffonts\` for the fonts, \`pdftotext -bbox-layout\` for the line boxes per region.` : `**Not observed**: ${ppt.reason}.`}`,
    "- **PowerPoint line count (expected).** A prediction, kept next to the observed count. For each placeholder the report reads back from the written .pptx: the text, `sz`, `lnSpc/spcPts`, the frame width minus `lIns`/`rIns`, `a:noAutofit`, and the theme font reference (`+mj-lt` heading, `+mn-lt` body). It loads the advance widths (`hmtx`) of that real font file with pptx-ts/measure (`parseFontMetrics`) and wraps the text greedily at spaces with `measureLayout` (pptx-ts 5.0.0): a word that does not fit the rest of the line starts a new line; a word wider than the box breaks between characters. Chrome is not used (D11).",
    `- **Conservative column.** The same wrap with every advance widened by pptx-ts' \`WIDTH_SAFETY_FACTOR\` (${WIDTH_SAFETY_FACTOR}). pptx-ts calibrated that factor against PowerPoint, which lays text out at device resolution and rounds glyph advances up, so it wraps a little earlier than raw advances. Where the two PowerPoint columns differ, the text box sits near a line break and the prediction is uncertain.`,
    "- **What the prediction cannot know.** PowerPoint's own line breaker is closed. The model uses raw advances without kerning, ligatures or other OpenType shaping (Chrome kerns by default; PowerPoint kerns only from the `kern` size in the run properties, which this file does not set). It does not model PowerPoint's rounding of advances at screen resolution, its hyphenation and East Asian line break rules, or a font fallback for missing glyphs. A real PowerPoint render is still the hand check (#6).",
    `- **.pptx render tool.** ${meta.soffice ? `Found: LibreOffice ${meta.loVersion} at \`${meta.soffice}\`, with poppler (\`pdffonts\`, \`pdftotext\`, \`pdftoppm\`). Each .pptx is converted to PDF; \`pdffonts\` lists the fonts LibreOffice used; \`pdftotext -bbox-layout\` gives the line boxes, counted per region (a line belongs to the lowest region that starts above it in its column). The LibreOffice column is LibreOffice's layout, not PowerPoint's.` : "None found: no `soffice` (LibreOffice) on PATH or in /Applications. The LibreOffice column and the side by side images are absent."}`,
    "",
  ];
  if (meta.soffice) {
    lines.push("## Fonts LibreOffice used (pdffonts)", "", "| Style | Fonts in the PDF | Style fonts? |", "|---|---|---|");
    for (const s of styles) {
      const lo = meta.fontsByStyle[s];
      lines.push(`| ${s} | ${lo?.fonts.join(", ") ?? "n/a"} | ${lo?.rightFonts ? "yes (embedded fonts used)" : "**no: substitute fonts**; LibreOffice column left empty"} |`);
    }
    lines.push("");
  }
  lines.push("## Fonts PowerPoint used (pdffonts)", "");
  if (ppt.observed) {
    lines.push("| Style | Opened, shapes per slide (tables/charts/groups) | Fonts on the content slides | Style fonts? | Where PowerPoint found them | Other fonts in the PDF |", "|---|---|---|---|---|---|");
    for (const s of styles) {
      const st = ppt.byStyle[s]!;
      const shapes = st.file.slides.map((x) => `${x.shapes}${x.tables || x.charts || x.groups ? ` (${x.tables}/${x.charts}/${x.groups})` : ""}`).join(" ");
      const other = st.pdf.fonts.filter((f) => !st.pdf.contentFonts.includes(f));
      lines.push(`| ${s} | ${st.file.slides.length} slides: ${shapes} | ${fontList(st.pdf.contentFonts)} | ${st.pdf.rightFonts ? "yes" : "**no: substitute fonts**; observed column left empty"} | ${Object.entries(st.sources).map(([f, src]) => `${f}: ${src}`).join("; ")} | ${other.length ? fontList(other) + " (table, chart or diagram slides)" : "none"} |`);
    }
    lines.push("", `PowerPoint was ${ppt.wasRunning ? "running before; it was left running and only the spike files were closed" : "not running before; it was quit at the end"}. "Where PowerPoint found them" is read from the file system after the run: a font file in ~/Library/Fonts or /Library/Fonts, a folder in the Office cloud font cache, or neither (then only the embedded font can have supplied it).`, "");
  } else {
    lines.push(`Not observed: ${ppt.reason}.`, "");
  }
  lines.push("## Line counts per text box", "",
    "| Style | Slide | Layout | Region | Font | Size pt | Line pt | Width pt | Autofit off | Chrome | PowerPoint (font metrics) | PowerPoint conservative | LibreOffice | PowerPoint observed | Chrome vs PowerPoint predicted | Chrome vs PowerPoint observed |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
  const notObserved = ppt.observed ? "not observed (substitute fonts)" : "not observed";
  for (const r of rows) {
    const near = r.powerpoint !== r.conservative ? " (near a break)" : "";
    const observed = r.observed === null ? notObserved : String(r.observed);
    const vsObserved = r.observed === null ? "n/a" : diffObserved(r) ? "**DIFFERENT**" : "same";
    lines.push(`| ${r.style} | ${r.slide} | ${r.layout} | ${r.region} | ${r.font} | ${r.sizePt} | ${r.lineSpacingPt} | ${+r.widthPt.toFixed(1)} | ${r.autofitOff ? "yes" : "**no**"} | ${r.chrome} | ${r.powerpoint} | ${r.conservative} | ${r.libreoffice ?? "n/a"} | ${observed} | ${diff(r) ? "**DIFFERENT**" : "same"}${near} | ${vsObserved} |`);
  }
  if (!ppt.observed) lines.push("", `PowerPoint observed column: not observed because ${ppt.reason}.`);
  if (meta.images.length) lines.push("", "## Side by side images (Chrome left; LibreOffice or PowerPoint right, named in the file)", "", ...meta.images.map((p) => `- \`${p}\``));
  const loRows = rows.filter((r) => r.libreoffice !== null);
  lines.push("", "## Counts", "");
  for (const s of styles) {
    const rs = rows.filter((r) => r.style === s);
    lines.push(`- ${s}: ${rs.filter(diff).length} of ${rs.length} text boxes differ (Chrome vs PowerPoint predicted); ${ppt.observed ? `${rs.filter(diffObserved).length} of ${rs.filter((r) => r.observed !== null).length} differ (Chrome vs PowerPoint observed)` : "PowerPoint not observed"}; ${rs.filter((r) => r.powerpoint !== r.conservative).length} near a break; ${rs.filter((r) => r.libreoffice !== null && r.libreoffice !== r.chrome).length} differ between Chrome and LibreOffice.`);
  }
  lines.push(`- Chrome vs LibreOffice: ${loRows.filter((r) => r.libreoffice !== r.chrome).length} of ${loRows.length} text boxes with a LibreOffice count differ.`);
  const obsRows = rows.filter((r) => r.observed !== null);
  lines.push("", `**Differing text boxes (Chrome vs PowerPoint predicted): ${rows.filter(diff).length} of ${rows.length}.**`, "",
    ppt.observed ? `**Differing text boxes (Chrome vs PowerPoint observed): ${obsRows.filter(diffObserved).length} of ${obsRows.length}${obsRows.length < rows.length ? ` (${rows.length - obsRows.length} not observed: substitute fonts)` : ""}.**` : `**Differing text boxes (Chrome vs PowerPoint observed): not observed (${ppt.reason}).**`, "");
  return lines.join("\n");
}

if (import.meta.main) {
  const args = Bun.argv.slice(2);
  const outAt = args.indexOf("--out");
  const outDir = outAt >= 0 ? args[outAt + 1]! : join("out", "textfit");
  const drivePowerpoint = args.includes("--powerpoint");
  const work = await mkdtemp(join(tmpdir(), "folio-textfit-"));
  const pngDir = join(work, "png");
  const sideDir = join(outDir, "side-by-side");
  await mkdir(pngDir, { recursive: true });
  await mkdir(sideDir, { recursive: true });
  const soffice = SOFFICE_PATHS.find((p) => existsSync(p)) ?? null;
  const poppler = ["pdffonts", "pdftotext", "pdftoppm"].every(which);
  const renderTool = soffice && poppler ? soffice : null;
  const loVersion = renderTool ? run([renderTool, "--version"]).out.trim().split(/\s+/).slice(1, 2).join("") : "";

  const browser = await chromium.launch();
  const rows: Row[] = [];
  const fontsByStyle: Record<string, PdfResult | null> = {};
  const images: string[] = [];
  try {
    const names = allStyleNames();
    const built = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await buildStyle(n, work)] as const)));
    // One PowerPoint session for all styles (src/powerpoint.ts), only on request: it opens windows.
    const pptRun = !drivePowerpoint ? { ok: false as const, reason: "PowerPoint was not driven in this run (`bun run textfit -- --powerpoint` drives it)" }
      : !poppler ? { ok: false as const, reason: "poppler (pdffonts, pdftotext, pdftoppm) is not installed" }
      : await powerpointPdfs(names.map((n) => built[n]!.pptx), join(work, "powerpoint"));
    const pptByStyle: Record<string, PptStyle> = {};
    const page = await browser.newPage({ viewport: { width: STAGE.w, height: STAGE.h }, deviceScaleFactor: 1 });
    for (const name of names) {
      const style = await loadStyle(join("styles", `${name}.json`));
      const content = await loadContent(join("content", `${name}.json`));
      const { pptx, html } = built[name]!;
      const pkg = unzipSync(new Uint8Array(await Bun.file(pptx).arrayBuffer()));
      const metrics = await fontRegistry(style);
      const chrome = await chromeLines(page, html, pngDir, name);
      const lo = renderTool ? await libreOffice(renderTool, pptx, style, content.slides, metrics.byRole, work) : null;
      fontsByStyle[name] = lo;
      const pptFile = pptRun.ok ? pptRun.files.find((f) => f.pptx === resolve(pptx))! : null;
      const ppt = pptFile ? await readPdf(pptFile.pdf, style, content.slides, metrics.byRole, join(work, `${name}-powerpoint`)) : null;
      if (pptFile && ppt) {
        const families = [...new Set(ppt.contentFonts.flatMap((f) => (f.family ? [f.family] : [])))];
        pptByStyle[name] = { file: pptFile, pdf: ppt, sources: Object.fromEntries(await Promise.all(families.map(async (f) => [f, await fontSource(f)] as const))) };
      }
      for (const [i, slide] of content.slides.entries()) {
        const regions = LAYOUTS[slide.layout].filter((r): r is TextRegion => r.kind !== "picture");
        for (const box of pptxBoxes(pkg, i + 1, regions)) {
          const family = style.fonts[box.font];
          rows.push({
            style: name, slide: i + 1, layout: slide.layout, region: box.region,
            font: family, sizePt: box.sizePt, lineSpacingPt: box.lineSpacingPt, widthPt: box.widthPt, autofitOff: box.autofitOff,
            chrome: chrome.counts[i]![box.region]!,
            powerpoint: powerpointLines(box, family, metrics.resolve, 1),
            conservative: powerpointLines(box, family, metrics.resolve, WIDTH_SAFETY_FACTOR),
            libreoffice: lo?.rightFonts ? lo.counts[i]![box.region]! : null,
            observed: ppt?.rightFonts ? ppt.counts[i]![box.region]! : null,
          });
        }
        const label = `${name} slide ${i + 1} (${slide.layout})`;
        if (lo) {
          const out = join(sideDir, `${name}-${i + 1}.png`);
          await sideBySide(page, chrome.pngs[i]!, lo.pngs[i]!, label, out);
          images.push(out);
        }
        if (ppt) {
          const out = join(sideDir, `${name}-${i + 1}-powerpoint.png`);
          await sideBySide(page, chrome.pngs[i]!, ppt.pngs[i]!, label, out, `PowerPoint ${pptRun.ok ? pptRun.version : ""} PDF`);
          images.push(out);
        }
      }
      if (metrics.approximated.size) throw new Error(`${name}: fonts measured by heuristic, not by their file: ${[...metrics.approximated].join(", ")}`);
    }
    if (pptRun.ok) {
      // Keep PowerPoint's own PDFs next to the report.
      await mkdir(join(outDir, "powerpoint"), { recursive: true });
      for (const f of pptRun.files) await Bun.write(join(outDir, "powerpoint", f.pdf.split("/").pop()!), Bun.file(f.pdf));
    }
    const pptMeta: PptMeta = pptRun.ok ? { observed: true, version: pptRun.version, wasRunning: pptRun.wasRunning, byStyle: pptByStyle } : { observed: false, reason: pptRun.reason };
    const md = report(rows, { chrome: browser.version(), soffice: renderTool, loVersion, fontsByStyle, images, ppt: pptMeta });
    await Bun.write(join(outDir, "report.md"), md);
    console.log(md.split("\n").filter((l) => l.startsWith("- ") && l.includes("differ") || l.startsWith("**Differing")).join("\n"));
    console.log(`wrote ${join(outDir, "report.md")} and ${images.length} side by side images in ${sideDir}`);
  } finally {
    await browser.close();
    await rm(work, { recursive: true, force: true });
  }
}
