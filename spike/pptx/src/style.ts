// A style, held as data (GLOSSARY: Style; D26). Spike subset of the D27 roles:
// colour roles, the heading and body font roles with their font files, one corner
// radius, and a size and colour per text role.
import { dirname, join } from "node:path";
import type { TextRole } from "./regions";

export type Hex = string;

export const COLOUR_ROLES = ["paper", "ink", "muted", "line", "panel", "panelText", "accent", "positive", "negative", "warning"] as const;
export type ColourRole = (typeof COLOUR_ROLES)[number];
export type FontRole = "heading" | "body";
export const TEXT_ROLES = ["title", "subtitle", "body", "number", "caption"] as const satisfies readonly TextRole[];

export interface TextStyle {
  font: FontRole;
  /** Font size in stage pixels (1920 by 1080 stage). */
  size: number;
  colour: ColourRole;
}

/** Native table (folio #4): colour roles for the header row, body text and rules. */
export interface TableStyle {
  headerFill: ColourRole;
  headerText: ColourRole;
  headerFont: FontRole;
  text: ColourRole;
  font: FontRole;
  rule: ColourRole;
  /** Cell text size in stage pixels. */
  size: number;
}

/** Native bar chart (folio #4): one colour role per series, in order, plus text and rules. */
export interface ChartStyle {
  series: ColourRole[];
  text: ColourRole;
  font: FontRole;
  rule: ColourRole;
  /** Axis and legend text size in stage pixels. */
  size: number;
}

/** Pele diagram (folio #5): colour roles of the node fill and outline, the label text, the edge lines and
 * the edge label background, the font role and the node label size. Pele sets edge labels a little smaller. */
export interface DiagramStyle {
  nodeFill: ColourRole;
  nodeLine: ColourRole;
  text: ColourRole;
  edge: ColourRole;
  labelFill: ColourRole;
  font: FontRole;
  /** Node label size in stage pixels; Pele lays the diagram out at this size. */
  size: number;
}

export interface Style {
  name: string;
  colours: Record<ColourRole, Hex>;
  /** Family names. Each must match the family name inside its font file. */
  fonts: Record<FontRole, string>;
  /** Font file paths, relative to the style file. */
  fontFiles: Record<FontRole, string>;
  /** Corner radius in stage pixels. */
  radius: number;
  text: Record<TextRole, TextStyle>;
  table: TableStyle;
  chart: ChartStyle;
  diagram: DiagramStyle;
}

// Line height as a multiple of the font size, the same in both renderers (D42: line spacing
// in points in the .pptx, the same value in pixels in the HTML, never "single" or "normal").
export const LINE_HEIGHT_RATIO = 1.2;
/** Line height of a text role in stage pixels. */
export const lineHeightPx = (t: TextStyle) => t.size * LINE_HEIGHT_RATIO;

const HEX = /^[0-9A-F]{6}$/;

/** Loads a style and resolves its font file paths to absolute paths. */
export async function loadStyle(path: string): Promise<Style> {
  const raw = (await Bun.file(path).json()) as Style;
  const fail = (msg: string): never => { throw new Error(`${path}: ${msg}`); };
  for (const role of COLOUR_ROLES) {
    const v = raw.colours?.[role];
    if (typeof v !== "string" || !HEX.test(v)) fail(`colour role "${role}" must be 6 upper-case hex digits, got ${JSON.stringify(v)}`);
  }
  for (const f of ["heading", "body"] as const) {
    if (!raw.fonts?.[f]) fail(`fonts.${f} is required`);
    if (!raw.fontFiles?.[f]) fail(`fontFiles.${f} is required`);
    raw.fontFiles[f] = join(dirname(path), raw.fontFiles[f]);
    if (!(await Bun.file(raw.fontFiles[f]).exists())) fail(`font file ${raw.fontFiles[f]} is missing`);
  }
  if (typeof raw.radius !== "number" || raw.radius < 0) fail("radius must be a number >= 0");
  for (const t of TEXT_ROLES) {
    const s = raw.text?.[t];
    if (!s || (s.font !== "heading" && s.font !== "body") || !(s.size > 0) || !COLOUR_ROLES.includes(s.colour)) fail(`text.${t} needs font (heading|body), size > 0 and a colour role`);
  }
  const isRole = (v: unknown) => COLOUR_ROLES.includes(v as ColourRole);
  const isFont = (v: unknown) => v === "heading" || v === "body";
  const tb = raw.table;
  if (!tb || ![tb.headerFill, tb.headerText, tb.text, tb.rule].every(isRole) || ![tb.headerFont, tb.font].every(isFont) || !(tb.size > 0)) fail("table needs colour roles headerFill, headerText, text, rule, font roles headerFont, font, and size > 0");
  const ch = raw.chart;
  if (!ch || !Array.isArray(ch.series) || ch.series.length === 0 || ![...ch.series, ch.text, ch.rule].every(isRole) || !isFont(ch.font) || !(ch.size > 0)) fail("chart needs a non-empty series list of colour roles, colour roles text and rule, a font role and size > 0");
  const dg = raw.diagram;
  if (!dg || ![dg.nodeFill, dg.nodeLine, dg.text, dg.edge, dg.labelFill].every(isRole) || !isFont(dg.font) || !(dg.size > 0)) fail("diagram needs colour roles nodeFill, nodeLine, text, edge, labelFill, a font role and size > 0");
  return raw;
}
