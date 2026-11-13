import type { RoleName } from "./roles";

// D13: a slide is a 1920 by 1080 stage with named regions per layout. D11,
// D12: this module is plain data, apart from any renderer, so that the HTML
// renderer (src/deck-render.ts) and the PowerPoint renderer of the second
// stage read the same layouts. D14: a region names a type role; its box on the
// grid is layout data, not a style value.
//
// Ticket #16 proves the deck path, not the look: two layouts, placed plainly.
// Designed layouts come later (D48).

/** The slide grid: 1920 by 1080 units, 16:9 (D6). */
export const STAGE = { width: 1920, height: 1080 } as const;

/** A box on the slide grid, in grid units from the top left corner. */
export type GridBox = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

/** The slide type roles (src/roles.ts): a region's text takes its type from one of them, not from the print type roles. */
export type SlideTypeRoleName = Extract<RoleName, "slide-display" | "slide-title" | "slide-body">;

/**
 * One region of a layout: its type role, its box on the grid, and whether a
 * slide must fill it.
 */
export type Region = { readonly role: SlideTypeRoleName; readonly box: GridBox; readonly required: boolean };

/** A layout: its regions by name, in reading order. */
export type SlideLayout = { readonly regions: { readonly [region: string]: Region } };

export const SLIDE_LAYOUTS = {
  // The first slide of a deck: its title and a line under it.
  cover: {
    regions: {
      title: { role: "slide-display", box: { x: 160, y: 300, width: 1600, height: 360 }, required: true },
      subtitle: { role: "slide-body", box: { x: 160, y: 700, width: 1600, height: 200 }, required: false },
    },
  },
  // One point, large, with an optional line of support under it.
  statement: {
    regions: {
      statement: { role: "slide-title", box: { x: 160, y: 200, width: 1600, height: 440 }, required: true },
      body: { role: "slide-body", box: { x: 160, y: 700, width: 1600, height: 260 }, required: false },
    },
  },
} as const satisfies { readonly [layout: string]: SlideLayout };

export type SlideLayoutName = keyof typeof SLIDE_LAYOUTS;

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
