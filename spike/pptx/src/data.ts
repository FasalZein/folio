// The data file of a deck (folio #4): the numbers behind its table slide and its chart slide.
// Both slides show the same data, so a number is written once (D20). Editing this file is the
// only step needed to change the table, the chart cache and the chart's embedded workbook.

export interface DataSeries {
  name: string;
  /** One value per category, in category order. */
  values: number[];
}

export interface DeckData {
  /** Slide titles of the table slide, the chart slide and the diagram slide (folio #5). */
  titles: { table: string; chart: string; diagram: string };
  /** Header of the table's first column (the category column). */
  categoryHeader: string;
  categories: string[];
  series: DataSeries[];
}

export async function loadData(path: string): Promise<DeckData> {
  const raw = (await Bun.file(path).json()) as DeckData;
  const fail = (msg: string): never => { throw new Error(`${path}: ${msg}`); };
  if (!raw.titles?.table || !raw.titles?.chart || !raw.titles?.diagram) fail("titles.table, titles.chart and titles.diagram are required");
  if (!raw.categoryHeader) fail("categoryHeader is required");
  if (!Array.isArray(raw.categories) || raw.categories.length === 0) fail("categories must be a non-empty list");
  if (!Array.isArray(raw.series) || raw.series.length === 0) fail("series must be a non-empty list");
  for (const s of raw.series) {
    if (!s.name) fail("every series needs a name");
    if (!Array.isArray(s.values) || s.values.length !== raw.categories.length || !s.values.every(Number.isFinite)) fail(`series "${s.name}" needs one finite number per category (${raw.categories.length})`);
  }
  return raw;
}
