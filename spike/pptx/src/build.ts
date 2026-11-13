// One command: per style, write <out>/<style>.pptx and <out>/<style>.html with the same four slides.
// Usage: bun src/build.ts [--out dir] [style ...]   (default: every styles/*.json, out dir "out")
import { readdirSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { lineHeightPx, loadStyle, type ColourRole, type Style } from "./style";
import { loadContent, type DeckContent } from "./content";
import { LAYOUTS, LAYOUT_NAMES, STAGE, type Rect } from "./regions";
import type { Box, DeckTheme, DeckWriter, PlaceholderSpec, ThemeColour } from "./writer";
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

export function buildDeck(style: Style, content: DeckContent, writer: DeckWriter): DeckWriter {
  writer.setSlideSize(STAGE.w / PX_PER_INCH, STAGE.h / PX_PER_INCH);
  writer.setTheme(themeFromStyle(style));
  for (const name of LAYOUT_NAMES) {
    // Title placeholder idx 0; the other placeholders count up from 1 in region order.
    let next = 1;
    const placeholders: PlaceholderSpec[] = LAYOUTS[name].map((r): PlaceholderSpec => {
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
  return writer;
}

export async function buildStyle(name: string, outDir: string): Promise<{ pptx: string; html: string }> {
  const style = await loadStyle(join("styles", `${name}.json`));
  const content = await loadContent(join("content", `${name}.json`));
  const pptx = join(outDir, `${name}.pptx`);
  const html = join(outDir, `${name}.html`);
  const writer = buildDeck(style, content, createPptxTsWriter());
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
