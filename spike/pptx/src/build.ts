// One command: per style, write <out>/<style>.pptx and <out>/<style>.html with the same four content slides.
// The .pptx also gets a table slide and a chart slide from data/<style>.json (folio #4), and a
// diagram slide: diagrams/decision.mmd rendered by Pele and converted to native shapes (folio #5).
// Usage: bun src/build.ts [--out dir] [style ...]   (default: every styles/*.json, out dir "out")
import { readdirSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { lineHeightPx, loadStyle, type ColourRole, type Style } from "./style";
import { loadContent, type DeckContent } from "./content";
import { loadData, type DeckData } from "./data";
import { DATA_FRAMES, DATA_LAYOUTS, DATA_LAYOUT_NAMES, LAYOUTS, LAYOUT_NAMES, STAGE, type Rect, type Region } from "./regions";
import type { BarChartSpec, Box, DeckTheme, DeckWriter, DiagramSpec, PlaceholderSpec, TableSpec, ThemeColour } from "./writer";
import { convertPeleSvg, renderPele, type Converted } from "./diagram";
import { createPptxTsWriter } from "./pptx-ts-writer";
import { buildHtml } from "./html";
import { bandedPng } from "./image";

// Stage pixels per inch: 1920 px maps to a 13.333 in wide slide (PowerPoint widescreen),
// so one stage pixel is half a point.
export const PX_PER_INCH = 144;
const POINTS_PER_INCH = 72;

// Role -> theme slot map. Each slot takes a style role value, so all twelve
// slots come from the style and none keeps the Office default.
export function themeFromStyle(style: Style): DeckTheme {
  const c = style.colours;
  return {
    colours: {
      dk1: c.ink,
      lt1: c.paper,
      dk2: c.panelText,
      lt2: c.panel,
      accent1: c.accent,
      accent2: c.muted,
      accent3: c.line,
      accent4: c.positive,
      accent5: c.negative,
      accent6: c.warning,
      hlink: c.accent,
      folHlink: c.muted,
    },
    headingFont: style.fonts.heading,
    bodyFont: style.fonts.body,
  };
}

// Role -> scheme colour, through the master's default colour map
// (tx1 -> dk1, bg1 -> lt1, tx2 -> dk2, bg2 -> lt2). Slides and layouts use only these references,
// so a theme change in PowerPoint restyles them (D44 b).
export const ROLE_SCHEME: Record<ColourRole, ThemeColour> = {
  ink: "tx1",
  paper: "bg1",
  panelText: "tx2",
  panel: "bg2",
  accent: "accent1",
  muted: "accent2",
  line: "accent3",
  positive: "accent4",
  negative: "accent5",
  warning: "accent6",
};

const toInches = (r: Rect): Box => ({ x: r.x / PX_PER_INCH, y: r.y / PX_PER_INCH, w: r.w / PX_PER_INCH, h: r.h / PX_PER_INCH });
export const pxToPt = (px: number) => (px / PX_PER_INCH) * POINTS_PER_INCH;

/** The generated images per picture region, the same bytes for both renderers. */
export function imagesFor(style: Style): Record<string, Uint8Array> {
  const out: Record<string, Uint8Array> = {};
  for (const regions of Object.values(LAYOUTS)) {
    for (const r of regions) if (r.kind === "picture") out[r.name] = bandedPng(r.w, r.h, style.colours.panel, style.colours.accent);
  }
  return out;
}

/** The table slide's table: header row from the data file, one row per category. */
export function tableFor(style: Style, data: DeckData): TableSpec {
  const t = style.table;
  return {
    kind: "table",
    box: toInches(DATA_FRAMES.dataTable),
    header: [data.categoryHeader, ...data.series.map((s) => s.name)],
    rows: data.categories.map((c, i) => [c, ...data.series.map((s) => String(s.values[i]))]),
    align: ["left", ...data.series.map(() => "right" as const)],
    sizePt: pxToPt(t.size),
    headerFill: ROLE_SCHEME[t.headerFill],
    headerText: ROLE_SCHEME[t.headerText],
    headerFont: t.headerFont,
    text: ROLE_SCHEME[t.text],
    font: t.font,
    rule: ROLE_SCHEME[t.rule],
  };
}

/** The chart slide's bar chart: series colours from the style's chart series roles, in order. */
export function chartFor(style: Style, data: DeckData): BarChartSpec {
  const c = style.chart;
  if (data.series.length > c.series.length) throw new Error(`style ${style.name} names ${c.series.length} chart series colours, data has ${data.series.length} series`);
  return {
    kind: "barChart",
    box: toInches(DATA_FRAMES.dataChart),
    categories: data.categories,
    series: data.series.map((s, i) => ({ name: s.name, values: s.values, colour: ROLE_SCHEME[c.series[i]!] })),
    sizePt: pxToPt(c.size),
    text: ROLE_SCHEME[c.text],
    font: c.font,
    rule: ROLE_SCHEME[c.rule],
  };
}

/** The one diagram of the spike (folio #5). Its labels are the expected slide text in the check. */
export const DIAGRAM_SOURCE = join("diagrams", "decision.mmd");

/** Renders the diagram source with Pele in the style's font and converts the SVG for the diagram frame. */
export async function diagramFor(style: Style): Promise<Converted & { svg: string }> {
  const { svg } = await renderPele(await Bun.file(DIAGRAM_SOURCE).text(), style, "decision");
  const converted = convertPeleSvg(svg, { style, frame: DATA_FRAMES.dataDiagram, pxPerInch: PX_PER_INCH, scheme: ROLE_SCHEME, name: "Decision diagram" });
  return { ...converted, svg };
}

export function buildDeck(style: Style, content: DeckContent, data: DeckData, diagram: DiagramSpec, writer: DeckWriter): DeckWriter {
  writer.setSlideSize(STAGE.w / PX_PER_INCH, STAGE.h / PX_PER_INCH);
  writer.setTheme(themeFromStyle(style));
  const layouts: [string, readonly Region[]][] = [
    ...LAYOUT_NAMES.map((n) => [n, LAYOUTS[n]] as [string, readonly Region[]]),
    ...DATA_LAYOUT_NAMES.map((n) => [n, DATA_LAYOUTS[n]] as [string, readonly Region[]]),
  ];
  for (const [name, regions] of layouts) {
    // Title placeholder idx 0; the other placeholders count up from 1 in region order.
    let next = 1;
    const placeholders: PlaceholderSpec[] = regions.map((r): PlaceholderSpec => {
      const idx = r.kind === "title" ? 0 : next++;
      if (r.kind === "picture") return { name: r.name, kind: "picture", idx, box: toInches(r), radius: style.radius / PX_PER_INCH };
      const t = style.text[r.role];
      return { name: r.name, kind: r.kind, idx, box: toInches(r), font: t.font, sizePt: pxToPt(t.size), lineSpacingPt: pxToPt(lineHeightPx(t)), colour: ROLE_SCHEME[t.colour] };
    });
    writer.defineLayout({ name, background: ROLE_SCHEME.paper, placeholders });
  }
  const images = imagesFor(style);
  for (const slide of content.slides) {
    const pictures = Object.fromEntries(LAYOUTS[slide.layout].filter((r) => r.kind === "picture").map((r) => [r.name, images[r.name]!]));
    writer.addSlide(slide.layout, slide.text, pictures);
  }
  // The data slides come after the content slides: the table, then the chart (folio #4).
  writer.addSlide("dataTable", { title: data.titles.table }, {}, [tableFor(style, data)]);
  writer.addSlide("dataChart", { title: data.titles.chart }, {}, [chartFor(style, data)]);
  writer.addSlide("dataDiagram", { title: data.titles.diagram }, {}, [diagram]);
  return writer;
}

export async function buildStyle(name: string, outDir: string): Promise<{ pptx: string; html: string }> {
  const style = await loadStyle(join("styles", `${name}.json`));
  const content = await loadContent(join("content", `${name}.json`));
  const data = await loadData(join("data", `${name}.json`));
  const pptx = join(outDir, `${name}.pptx`);
  const html = join(outDir, `${name}.html`);
  const writer = buildDeck(style, content, data, (await diagramFor(style)).spec, createPptxTsWriter());
  // Embed both theme fonts (all spike fonts are SIL OFL, which allows embedding; D42).
  for (const role of ["heading", "body"] as const) {
    await writer.embedFont(style.fonts[role], new Uint8Array(await Bun.file(style.fontFiles[role]).arrayBuffer()));
  }
  await Bun.write(pptx, await writer.toBytes());
  await Bun.write(html, await buildHtml(style, content, imagesFor(style)));
  return { pptx, html };
}

export const allStyleNames = () => readdirSync("styles").filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).sort();

if (import.meta.main) {
  const args = Bun.argv.slice(2);
  const outAt = args.indexOf("--out");
  const outDir = outAt >= 0 ? args.splice(outAt, 2)[1]! : "out";
  const names = args.length ? args : allStyleNames();
  await mkdir(outDir, { recursive: true });
  for (const name of names) {
    const { pptx, html } = await buildStyle(name, outDir);
    console.log(`wrote ${pptx} and ${html}`);
  }
}
