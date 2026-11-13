// Thin internal writer interface (D43). The build code talks only to DeckWriter,
// so the library behind it (pptx-ts now, PptxGenJS as fallback) can be swapped.

export type ThemeSlot =
  | "dk1" | "lt1" | "dk2" | "lt2"
  | "accent1" | "accent2" | "accent3" | "accent4" | "accent5" | "accent6"
  | "hlink" | "folHlink";

export interface DeckTheme {
  /** Every one of the twelve <a:clrScheme> slots, so no Office default survives. */
  colours: Record<ThemeSlot, string>;
  headingFont: string;
  bodyFont: string;
}

export interface Box { x: number; y: number; w: number; h: number } // inches

export interface PlaceholderSpec {
  name: string;
  kind: "title" | "body";
  idx: number;
  box: Box;
}

export interface LayoutSpec {
  name: string;
  background: string;
  placeholders: PlaceholderSpec[];
}

export interface DeckWriter {
  setTheme(theme: DeckTheme): void;
  defineLayout(layout: LayoutSpec): void;
  /** Adds a slide on a defined layout; keys are placeholder names. */
  addSlide(layout: string, text: Record<string, string>): void;
  toBytes(): Promise<Uint8Array>;
}
