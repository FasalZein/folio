// The slide grid (D13): a 1920 by 1080 stage with named regions per layout.
// Both renderers read this one definition: build.ts converts it to PowerPoint
// placeholders, html.ts to absolutely placed HTML boxes (D11).
// A region names a text role, never a colour, font or size; the style supplies those.

export const STAGE = { w: 1920, h: 1080 } as const;

/** A text role. The style maps each one to a font role, a size and a colour role. */
export type TextRole = "title" | "subtitle" | "body" | "number" | "caption";

/** Box on the stage, in stage pixels. */
export interface Rect { x: number; y: number; w: number; h: number }

export interface TextRegion extends Rect {
  name: string;
  /** PowerPoint placeholder kind: the slide title, or a body placeholder. */
  kind: "title" | "body";
  role: TextRole;
}

export interface PictureRegion extends Rect {
  name: string;
  kind: "picture";
}

export type Region = TextRegion | PictureRegion;

export const LAYOUT_NAMES = ["cover", "twoColumns", "fact", "imageRight"] as const;
export type LayoutName = (typeof LAYOUT_NAMES)[number];

export const LAYOUTS: Record<LayoutName, readonly Region[]> = {
  cover: [
    { name: "title", kind: "title", role: "title", x: 160, y: 280, w: 1600, h: 360 },
    { name: "subtitle", kind: "body", role: "subtitle", x: 160, y: 680, w: 1600, h: 220 },
  ],
  twoColumns: [
    { name: "title", kind: "title", role: "title", x: 160, y: 96, w: 1600, h: 240 },
    { name: "left", kind: "body", role: "body", x: 160, y: 380, w: 760, h: 600 },
    { name: "right", kind: "body", role: "body", x: 1000, y: 380, w: 760, h: 600 },
  ],
  fact: [
    { name: "number", kind: "body", role: "number", x: 160, y: 140, w: 1600, h: 460 },
    { name: "caption", kind: "body", role: "caption", x: 160, y: 640, w: 1600, h: 300 },
  ],
  imageRight: [
    { name: "title", kind: "title", role: "title", x: 120, y: 120, w: 840, h: 320 },
    { name: "body", kind: "body", role: "body", x: 120, y: 480, w: 840, h: 480 },
    { name: "image", kind: "picture", x: 1040, y: 120, w: 760, h: 840 },
  ],
};

// Data slides (folio #4): a slide layout with a title region, plus one frame on the slide for a
// native table or chart. The frame is not a placeholder; the object sits on the slide at that box.
// The text fit report (#3) covers only LAYOUTS above.
// Not named "table": LibreOffice 26.2 draws a slide on a layout named "table" with a white
// background instead of the layout's bg1 (finding 21).
// dataDiagram (folio #5): the Pele diagram slide; its frame holds the group of native shapes.
export const DATA_LAYOUT_NAMES = ["dataTable", "dataChart", "dataDiagram"] as const;
export type DataLayoutName = (typeof DATA_LAYOUT_NAMES)[number];

export const DATA_LAYOUTS: Record<DataLayoutName, readonly TextRegion[]> = {
  dataTable: [{ name: "title", kind: "title", role: "title", x: 160, y: 96, w: 1600, h: 180 }],
  dataChart: [{ name: "title", kind: "title", role: "title", x: 160, y: 96, w: 1600, h: 180 }],
  dataDiagram: [{ name: "title", kind: "title", role: "title", x: 160, y: 96, w: 1600, h: 180 }],
};

export const DATA_FRAMES: Record<DataLayoutName, Rect> = {
  dataTable: { x: 160, y: 320, w: 1600, h: 660 },
  dataChart: { x: 160, y: 320, w: 1600, h: 660 },
  dataDiagram: { x: 160, y: 320, w: 1600, h: 660 },
};
