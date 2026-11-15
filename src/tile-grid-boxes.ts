import type { GridBox } from "./slide-layouts";

// #43, D11: the places of the blocks, tiles and cards of a tile grid slide's
// tiles region, on the slide grid. Plain data from the same rules as the HTML
// renderer's CSS (src/deck-render.ts LAYOUT_CSS, src/components/stat-row.ts,
// src/components/grid.ts), never read from Chrome:
// - the blocks of the region share its height equally, a gutter apart;
// - a stat row is one row of equal tiles, a gutter apart; a stat row of
//   exactly five tiles (in the tiles variant) is the approved bento: twelve
//   columns and two rows, the first tile 5 columns wide and two rows high,
//   then 4 and 3 on the first row and 3 and 4 on the second;
// - a card grid has equal columns and rows that share the block's height;
//   each card takes its span of columns in source order and starts a new row
//   when its span does not fit in the row (CSS grid auto placement).

/** The tiles of the approved bento: column, span and row of each, on 12 columns and 2 rows. */
const BENTO = [
  { column: 0, span: 5, row: 0, rows: 2 },
  { column: 5, span: 4, row: 0, rows: 1 },
  { column: 9, span: 3, row: 0, rows: 1 },
  { column: 5, span: 3, row: 1, rows: 1 },
  { column: 8, span: 4, row: 1, rows: 1 },
] as const;
const BENTO_COLUMNS = 12;
const BENTO_ROWS = 2;
/** The number of tiles a stat row has when the HTML draws it as the bento. */
export const BENTO_TILES = BENTO.length;

/** Splits a length into n equal tracks with a gutter between them: the start and size of tracks from..from+span. */
function track(start: number, length: number, count: number, gutter: number, from: number, span: number): [number, number] {
  const size = (length - gutter * (count - 1)) / count;
  return [start + from * (size + gutter), span * size + (span - 1) * gutter];
}

/** The box of each of count blocks that share the region's height. */
export function blockBoxes(region: GridBox, count: number, gutter: number): GridBox[] {
  return Array.from({ length: count }, (_, i) => {
    const [y, height] = track(region.y, region.height, count, gutter, i, 1);
    return { x: region.x, y, width: region.width, height };
  });
}

/** The box of each tile of a stat row in its block: equal tiles in one row, or the bento. */
export function statRowBoxes(block: GridBox, tiles: number, bento: boolean, gutter: number): GridBox[] {
  if (bento && tiles === BENTO_TILES) {
    return BENTO.map((tile) => {
      const [x, width] = track(block.x, block.width, BENTO_COLUMNS, gutter, tile.column, tile.span);
      const [y, height] = track(block.y, block.height, BENTO_ROWS, gutter, tile.row, tile.rows);
      return { x, y, width, height };
    });
  }
  return Array.from({ length: tiles }, (_, i) => {
    const [x, width] = track(block.x, block.width, tiles, gutter, i, 1);
    return { x, y: block.y, width, height: block.height };
  });
}

/** The box of each card of a grid in its block, by the cards' spans in source order. */
export function cardGridBoxes(block: GridBox, columns: number, spans: readonly number[], gutter: number): GridBox[] {
  const places: { column: number; row: number; span: number }[] = [];
  let column = 0;
  let row = 0;
  for (const wanted of spans) {
    const span = Math.min(wanted, columns);
    if (column + span > columns) {
      row++;
      column = 0;
    }
    places.push({ column, row, span });
    column += span;
  }
  const rows = row + 1;
  return places.map((place) => {
    const [x, width] = track(block.x, block.width, columns, gutter, place.column, place.span);
    const [y, height] = track(block.y, block.height, rows, gutter, place.row, 1);
    return { x, y, width, height };
  });
}
