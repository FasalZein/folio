import type { TypeRoleName } from "./roles";

// D13: a slide is a 1920 by 1080 stage with named regions per layout. D11,
// D12: this module is plain data, apart from any renderer, so that the HTML
// renderer (src/deck-render.ts) and the PowerPoint renderer of the second
// stage read the same layouts. D14: a region names a type role; its box on the
// grid is layout data, not a style value.
//
// Ticket #16 proves the deck path, not the look: two layouts, placed plainly.
// Ticket #37 adds the three designed layouts of the approved Gulf slides
// (styles/gulf/DESIGN.md, D74): a tile grid, a chart with its takeaway (D81)
// and a timeline. Ticket #99 adds the table slide layout (D108). Their boxes are the approved slides' content box: 84 units
// in from the left and right edges, 66 from the top and 60 from the bottom.

/** The slide grid: 1920 by 1080 units, 16:9 (D6). */
export const STAGE = { width: 1920, height: 1080 } as const;

/** A box on the slide grid, in grid units from the top left corner. */
export type GridBox = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

/**
 * One region of a layout: its type role, its box on the grid, and whether a
 * slide must fill it.
 */
export type Region = { readonly role: TypeRoleName; readonly box: GridBox; readonly required: boolean };

/** A layout: what it is for, and its regions by name, in reading order. */
export type SlideLayout = { readonly purpose: string; readonly regions: { readonly [region: string]: Region } };

export const SLIDE_LAYOUTS = {
  // The first slide of a deck: its title and a line under it.
  cover: {
    purpose: "the first slide of a deck: its title and a line under it",
    regions: {
      title: { role: "display", box: { x: 160, y: 300, width: 1600, height: 360 }, required: true },
      subtitle: { role: "body", box: { x: 160, y: 700, width: 1600, height: 200 }, required: false },
    },
  },
  // One point, large, with an optional line of support under it.
  statement: {
    purpose: "one point, large, with an optional line of support under it",
    regions: {
      statement: { role: "title", box: { x: 160, y: 200, width: 1600, height: 440 }, required: true },
      body: { role: "body", box: { x: 160, y: 700, width: 1600, height: 260 }, required: false },
    },
  },
  // The approved tile grid slide: a one-line display title (a label may stand
  // at its right), then cards or big number tiles filling the rest.
  "tile-grid": {
    purpose: "a display title, then cards (a grid) or big number tiles (stat rows) that fill the slide",
    regions: {
      title: { role: "display", box: { x: 84, y: 66, width: 1752, height: 160 }, required: true },
      tiles: { role: "body", box: { x: 84, y: 252, width: 1752, height: 768 }, required: true },
    },
  },
  // D81: a bar chart on a deck takes this layout. The chart block's takeaway
  // is the slide title, with the highlight and total tiles under it on the
  // left, and the chart card on the right (src/deck-render.ts places them).
  chart: {
    purpose: "one bar chart: its takeaway as the slide title and its tiles on the left, the chart card on the right; a label may stand above the chart block",
    regions: {
      chart: { role: "body", box: { x: 84, y: 66, width: 1752, height: 954 }, required: true },
    },
  },
  // The approved timeline slide: a display title of up to two lines (a label
  // may stand at its right), then the timeline card.
  timeline: {
    purpose: "a display title, then a timeline that fills the slide below it",
    regions: {
      title: { role: "display", box: { x: 84, y: 66, width: 1752, height: 290 }, required: true },
      timeline: { role: "body", box: { x: 84, y: 380, width: 1752, height: 640 }, required: true },
    },
  },
  // D108: a data table on a deck takes this layout (styles/gulf/DESIGN.md
  // "Slide layouts for tables and pictures"): a title of up to two lines (a
  // label may stand above it), then one pipe table at the top of its region.
  // Not named "table": LibreOffice draws a layout of that name white (spike finding 21).
  "data-table": {
    purpose: "a title, then one pipe table under it at the slide type scale, with an optional source line below the table; the only place for a table on a deck",
    regions: {
      title: { role: "title", box: { x: 84, y: 66, width: 1752, height: 250 }, required: true },
      table: { role: "body", box: { x: 84, y: 340, width: 1752, height: 680 }, required: true },
    },
  },
} as const satisfies { readonly [layout: string]: SlideLayout };

export type SlideLayoutName = keyof typeof SLIDE_LAYOUTS;

/**
 * D81: the chart region's two columns, in grid units of its width: the
 * takeaway and tiles on the left, a gap, and the chart card on the right
 * (the approved chart slide: 430 and 44 of 1168 px). The chart card takes
 * the rest of the region. The HTML (src/deck-render.ts) and the PowerPoint
 * writer (src/deck-pptx-chart.ts) both lay the chart slide out from these.
 */
export const CHART_COLUMNS = { left: 645, gap: 66 } as const;

/** The region names of one layout; for a union of layouts, the names of each. */
export type RegionName<L extends SlideLayoutName> = L extends SlideLayoutName ? keyof (typeof SLIDE_LAYOUTS)[L]["regions"] & string : never;

export const SLIDE_LAYOUT_NAMES = Object.keys(SLIDE_LAYOUTS) as SlideLayoutName[];

export function isSlideLayoutName(name: string): name is SlideLayoutName {
  return Object.hasOwn(SLIDE_LAYOUTS, name);
}

/** The regions of a layout as [name, region] pairs, in reading order. */
export function regionsOf<L extends SlideLayoutName>(layout: L): [RegionName<L>, Region][] {
  return Object.entries(SLIDE_LAYOUTS[layout].regions) as [RegionName<L>, Region][];
}
