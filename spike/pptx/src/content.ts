// Slide content for one deck: which layout each slide uses and the text per region.
import { LAYOUTS, LAYOUT_NAMES, type LayoutName } from "./regions";

export interface SlideContent {
  layout: LayoutName;
  /** Text per text region name of the layout. */
  text: Record<string, string>;
}

export interface DeckContent { slides: SlideContent[] }

export async function loadContent(path: string): Promise<DeckContent> {
  const raw = (await Bun.file(path).json()) as DeckContent;
  for (const [i, s] of raw.slides.entries()) {
    if (!LAYOUT_NAMES.includes(s.layout)) throw new Error(`${path}: slide ${i + 1} has unknown layout ${s.layout}`);
    for (const r of LAYOUTS[s.layout]) {
      if (r.kind !== "picture" && !s.text[r.name]) throw new Error(`${path}: slide ${i + 1} (${s.layout}) has no text for region ${r.name}`);
    }
  }
  return raw;
}
