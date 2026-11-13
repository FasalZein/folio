import { basename } from "node:path";
import { loadStyle, type Style } from "./style";
import type { DeckTheme, DeckWriter } from "./writer";
import { createPptxTsWriter } from "./pptx-ts-writer";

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

export const STATEMENT_LAYOUT = "statement";

export function buildDeck(style: Style, writer: DeckWriter): DeckWriter {
  writer.setTheme(themeFromStyle(style));
  writer.defineLayout({
    name: STATEMENT_LAYOUT,
    background: style.colours.paper,
    placeholders: [
      { name: "title", kind: "title", idx: 0, box: { x: 0.6, y: 0.5, w: 8.8, h: 1.1 } },
      { name: "body", kind: "body", idx: 1, box: { x: 0.6, y: 1.8, w: 8.8, h: 3.2 } },
    ],
  });
  writer.addSlide(STATEMENT_LAYOUT, {
    title: `Style ${style.name}`,
    body: "This text sits in the body placeholder of the slide layout.",
  });
  return writer;
}

if (import.meta.main) {
  const [stylePath, outPath] = Bun.argv.slice(2);
  if (!stylePath) {
    console.error("usage: bun src/build.ts <style.json> [out.pptx]");
    process.exit(2);
  }
  const style = await loadStyle(stylePath);
  const out = outPath ?? `out/${basename(stylePath, ".json")}.pptx`;
  const bytes = await buildDeck(style, createPptxTsWriter()).toBytes();
  await Bun.write(out, bytes);
  console.log(`wrote ${out} (${bytes.byteLength} bytes) from ${stylePath}`);
}
