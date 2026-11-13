import PptxTs from "pptx-ts";
import type { DeckTheme, DeckWriter, LayoutSpec } from "./writer";

// pptx-ts 5.0.0 adapter. pptx-ts writes one shared slide master (slideMaster1.xml);
// each defineSlideMaster() call adds one slide layout under it.
export function createPptxTsWriter(): DeckWriter {
  const pptx = new PptxTs();
  pptx.layout = "LAYOUT_16x9";
  return {
    setTheme(theme: DeckTheme) {
      pptx.theme = {
        headFontFace: theme.headingFont,
        bodyFontFace: theme.bodyFont,
        colorScheme: { ...theme.colours },
      };
    },
    defineLayout(layout: LayoutSpec) {
      pptx.defineSlideMaster({
        title: layout.name,
        background: { color: layout.background },
        objects: layout.placeholders.map((p) => ({
          placeholder: {
            options: { name: p.name, type: p.kind, idx: p.idx, ...p.box },
          },
        })),
      });
    },
    addSlide(layout: string, text: Record<string, string>) {
      const slide = pptx.addSlide({ masterTitle: layout });
      for (const [name, value] of Object.entries(text)) {
        slide.addText(value, { placeholder: name });
      }
    },
    // writeFile() throws runtime/file-output-unavailable on Bun by design; toBytes() is the Bun path.
    toBytes: () => pptx.toBytes(),
  };
}
