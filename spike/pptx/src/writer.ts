// Thin internal writer interface (D43). The build code talks only to DeckWriter,
// so the library behind it (pptx-ts now, PptxGenJS as fallback) can be swapped.

export type ThemeSlot =
  | "dk1" | "lt1" | "dk2" | "lt2"
  | "accent1" | "accent2" | "accent3" | "accent4" | "accent5" | "accent6"
  | "hlink" | "folHlink";

/** A colour reference that a slide or layout may use: a scheme colour, never a literal. */
export type ThemeColour = "tx1" | "tx2" | "bg1" | "bg2" | "accent1" | "accent2" | "accent3" | "accent4" | "accent5" | "accent6";
/** A font reference: the theme heading (major) or body (minor) font, never a family name. */
export type ThemeFont = "heading" | "body";

export interface DeckTheme {
  /** Every one of the twelve <a:clrScheme> slots, so no Office default survives. */
  colours: Record<ThemeSlot, string>;
  headingFont: string;
  bodyFont: string;
}

export interface Box { x: number; y: number; w: number; h: number } // inches

export interface TextPlaceholderSpec {
  name: string;
  kind: "title" | "body";
  idx: number;
  box: Box;
  font: ThemeFont;
  sizePt: number;
  /** Exact line spacing in points (D42). */
  lineSpacingPt: number;
  colour: ThemeColour;
}

export interface PicturePlaceholderSpec {
  name: string;
  kind: "picture";
  idx: number;
  box: Box;
  /** Corner radius in inches. */
  radius: number;
}

export type PlaceholderSpec = TextPlaceholderSpec | PicturePlaceholderSpec;

export interface LayoutSpec {
  name: string;
  background: ThemeColour;
  placeholders: PlaceholderSpec[];
}

/** A native table (a:tbl) on a slide (folio #4). Cell text is plain text; colours and fonts are theme references. */
export interface TableSpec {
  kind: "table";
  box: Box;
  /** Header row cells, then body rows; every row has one cell per column. */
  header: string[];
  rows: string[][];
  /** Horizontal alignment per column. */
  align: ("left" | "right")[];
  sizePt: number;
  headerFill: ThemeColour;
  headerText: ThemeColour;
  headerFont: ThemeFont;
  text: ThemeColour;
  font: ThemeFont;
  /** Cell border colour. */
  rule: ThemeColour;
}

/** A native clustered column chart with its data embedded as a workbook, so Edit Data works (D39). */
export interface BarChartSpec {
  kind: "barChart";
  box: Box;
  categories: string[];
  series: { name: string; values: number[]; colour: ThemeColour }[];
  sizePt: number;
  text: ThemeColour;
  font: ThemeFont;
  /** Axis line and gridline colour. */
  rule: ThemeColour;
}

/** A point on the slide, in inches. */
export interface Point { x: number; y: number }

/** One edge line: a start point, then straight or cubic steps. Lines are not glued to nodes (D38). */
export interface DiagramEdge {
  start: Point;
  steps: ({ kind: "line"; to: Point } | { kind: "cubic"; c1: Point; c2: Point; to: Point })[];
  colour: ThemeColour;
  widthPt: number;
  /** A triangle arrow head at the last point. */
  arrowEnd: boolean;
}

/** Text of a node or an edge label: one entry per line, as the diagram renderer wrapped it. */
export interface DiagramText {
  lines: string[];
  colour: ThemeColour;
  font: ThemeFont;
  sizePt: number;
  lineSpacingPt: number;
}

/** A node: one shape that holds its own label, so moving the node moves its text. */
export interface DiagramNode {
  box: Box;
  /** Corner radius in inches; 0 is a plain rectangle. */
  radius: number;
  fill: ThemeColour;
  line: ThemeColour;
  lineWidthPt: number;
  text: DiagramText;
}

/** An edge label: a text box with a background fill. */
export interface DiagramLabel {
  box: Box;
  fill: ThemeColour;
  text: DiagramText;
}

/** A diagram as one group of native shapes (folio #5, D38): edges, then edge labels, then nodes (SVG paint order). */
export interface DiagramSpec {
  kind: "diagram";
  name: string;
  edges: DiagramEdge[];
  labels: DiagramLabel[];
  nodes: DiagramNode[];
}

export type DataObjectSpec = TableSpec | BarChartSpec | DiagramSpec;

export interface DeckWriter {
  /** Sets the slide size in inches. */
  setSlideSize(w: number, h: number): void;
  setTheme(theme: DeckTheme): void;
  defineLayout(layout: LayoutSpec): void;
  /** Adds a slide on a defined layout; keys are placeholder names. Images are PNG bytes. Data objects sit on the slide at their box. */
  addSlide(layout: string, text: Record<string, string>, images?: Record<string, Uint8Array>, objects?: DataObjectSpec[]): void;
  /** Embeds a regular font face (whole file) under the family name the theme uses (D42). */
  embedFont(family: string, fontFile: Uint8Array): Promise<void>;
  toBytes(): Promise<Uint8Array>;
}
