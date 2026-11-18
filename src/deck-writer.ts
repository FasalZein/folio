// D43: the thin interface the PowerPoint renderer (src/deck-pptx.ts) writes
// through. The library behind it is pptx-ts (src/pptx-ts-writer.ts), so a later
// swap stays small. D41: a layout or slide takes a colour only as a theme
// colour and a font only as the theme heading or body font, so no literal
// value can reach a layout or slide part. Literal values live in the theme only.
// D76: the one exception is a status or evidence colour. Its meaning must not
// change with the theme, so it is written as a fixed colour; a slide names it
// by role and the writer looks the value up in the style.
import { ROLE_NAMES, type RoleName } from "./roles";

/** The twelve colour slots of a theme. Every one is set, so no Office default survives. */
export type ThemeSlot =
  | "dk1" | "lt1" | "dk2" | "lt2"
  | "accent1" | "accent2" | "accent3" | "accent4" | "accent5" | "accent6"
  | "hlink" | "folHlink";

/** A colour reference for a layout or slide: a scheme colour, never a literal. */
export type ThemeColour = "tx1" | "tx2" | "bg1" | "bg2" | "accent1" | "accent2" | "accent3" | "accent4" | "accent5" | "accent6";

/** A font reference: the theme heading (major) or body (minor) font, never a family name. */
export type ThemeFont = "heading" | "body";

/** D76: the colour roles a slide writes as fixed colours, not as theme slots. */
export type FixedColourRole = Extract<RoleName, `status-${string}` | `evidence-${string}`>;

export const FIXED_COLOUR_ROLES: readonly FixedColourRole[] = ROLE_NAMES.filter((role): role is FixedColourRole => /^(status|evidence)-/.test(role));

export type DeckTheme = {
  /** Each slot as a colour like #1a2b3c. */
  colours: Readonly<Record<ThemeSlot, string>>;
  /** The style value of each status and evidence role, as a colour like #1a2b3c. Not theme slots (D76). */
  fixedColours: Readonly<Record<FixedColourRole, string>>;
  headingFont: string;
  bodyFont: string;
};

/** A box on the slide, in inches from the top left corner. */
export type Box = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };

/**
 * A text placeholder of a layout. PowerPoint knows a title by its type: one
 * title per layout, idx 0; the body placeholders count up from idx 1.
 */
export type TextPlaceholder = {
  name: string;
  kind: "title" | "body";
  idx: number;
  box: Box;
  font: ThemeFont;
  sizePt: number;
  /** D42: line spacing is written in points. */
  lineSpacingPt: number;
  /** The role's tracking as letter spacing in points, written on every run of the placeholder. */
  charSpacingPt: number;
  /** D123: every run of the placeholder is bold, because its role's weight is 600 or more. */
  bold: boolean;
  colour: ThemeColour;
  /** A filled box with round corners behind the text, and the text's insets in it; none: no fill and zero insets (D42). */
  card?: Card | undefined;
};

/** A placeholder's fill, corner radius and text insets, in inches. */
export type Card = { readonly fill: ThemeColour; readonly radius: number; readonly insets: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number } };

/**
 * A value of a native chart: the number behind the bar, and the Excel number
 * format code that shows it as the source writes it, unit included (D20, D82,
 * D84). The format, not a literal label, keeps the label tied to the
 * workbook, so Edit Data changes it.
 */
export type ChartValue = { readonly value: number; readonly format: string };

/**
 * D39, D68, Gulf "Chart rules": a native horizontal bar chart with an
 * embedded workbook. One series, ranked top to bottom as given; at most one
 * highlighted bar; each value labelled outside its bar end; the category
 * names on the axis; no value axis, grid lines, legend or chart title.
 * Colours and the font are theme references only, as in a layout.
 */
export type BarChartSpec = {
  readonly box: Box;
  readonly categories: readonly string[];
  readonly series: { readonly name: string; readonly values: readonly ChartValue[] };
  /** The index of the highlighted category, or none. */
  readonly highlight: number | undefined;
  readonly colours: { readonly bar: ThemeColour; readonly highlight: ThemeColour; readonly text: ThemeColour; readonly axis: ThemeColour };
  readonly axisLinePt: number;
  readonly font: ThemeFont;
  readonly sizePt: number;
  readonly boldValues: boolean;
  /** The gap between bars as a percentage of a bar's thickness. */
  readonly gapWidthPct: number;
  /**
   * The plot area inside the chart box, as shares of the box's width (the
   * category names sit left of it), and the value axis range, which leaves
   * room right of the longest bar and (D101) left of the smallest negative
   * bar for their labels. Without them PowerPoint picks both and can draw the
   * top label over its bar. No minimum when no value is below zero (PowerPoint
   * starts at 0); neither when every value is 0.
   */
  readonly plot: { readonly x: number; readonly w: number };
  readonly valueMin: number | undefined;
  readonly valueMax: number | undefined;
};

/**
 * A run of a paragraph: its text, its bold and italic, the target of the link
 * it is, if any, its own theme colour, if any, and whether a line break (a hard break in the source) comes
 * before it inside the same paragraph.
 */
export type TextRun = {
  readonly text: string;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly link: string | undefined;
  readonly lineBreakBefore: boolean;
  /** A colour of its own (the marked part of a title, #43); none: its placeholder's or paragraph's colour. */
  readonly colour?: ThemeColour | undefined;
};

/**
 * A slide paragraph: plain text in its placeholder's colour, text in a status
 * or evidence colour, or runs that carry inline formatting and links.
 */
export type SlideParagraph = string | { readonly text: string; readonly colour: FixedColourRole } | { readonly runs: readonly TextRun[] };

/**
 * #43: a paragraph of a native shape, with its own type: a shape holds the
 * label, the number and the caption of a tile, each in its type role.
 * spaceBeforePt is the room above the paragraph.
 */
export type ShapeParagraph = {
  readonly runs: readonly TextRun[];
  readonly font: ThemeFont;
  readonly sizePt: number;
  readonly lineSpacingPt: number;
  readonly charSpacingPt: number;
  readonly colour: ThemeColour;
  readonly spaceBeforePt: number;
};

/**
 * #43: a native shape on a slide that holds its own text: a card or a big
 * number tile (with a card: a filled round rectangle) or a label (no card,
 * zero insets). Text is top aligned; autofit is off (D42).
 */
export type TextShape = {
  readonly name: string;
  readonly box: Box;
  readonly card: Card | undefined;
  readonly align: "left" | "right" | "center";
  readonly paragraphs: readonly ShapeParagraph[];
  /** #44: middle centres the text in the box; default top. */
  readonly valign?: "top" | "middle" | undefined;
  /** #44: false keeps each paragraph on one line, as the HTML's nowrap does; default true. */
  readonly wrap?: boolean | undefined;
  /** #44: written as a text box (a diagram's line label), not as a shape. */
  readonly textBox?: boolean | undefined;
};

/** A point in inches from the top left corner of the slide. */
export type Point = { readonly x: number; readonly y: number };

/**
 * #44, D66: a line of a diagram: an open freeform path through its points, no
 * fill, an arrowhead at its last point when arrow is true. It is not glued to
 * any shape, so it stays where it is drawn and each point can be edited.
 */
export type LineShape = { readonly name: string; readonly points: readonly Point[]; readonly colour: ThemeColour; readonly widthPt: number; readonly arrow: boolean };

/**
 * #44, D66: a diagram as one group of native shapes: its lines, then its
 * shapes and text boxes in reading order. box is the group's frame: the
 * diagram's place and size in its region.
 */
export type DiagramGroup = { readonly name: string; readonly box: Box; readonly lines: readonly LineShape[]; readonly shapes: readonly TextShape[] };

/**
 * D110, D111: a native picture: the file as a data: URL, its box (the whole
 * picture, never cropped), the round corner of its frame in inches, and its
 * description as the alternative text.
 */
export type PictureShape = { readonly name: string; readonly box: Box; readonly src: string; readonly description: string; readonly radius: number };

/**
 * The native shapes of a slide: before, drawn ahead of the placeholder text
 * (so they come first in reading order); after, drawn after it; groups, the
 * diagrams, drawn last; pictures, drawn after the placeholder text. filledRegions names the regions these shapes fill
 * in place of their placeholder text: the slide holds no placeholder for
 * them, so no empty placeholder lies over the shapes (#63).
 */
export type SlideShapes = { readonly before: readonly TextShape[]; readonly after: readonly TextShape[]; readonly groups?: readonly DiagramGroup[] | undefined; readonly pictures?: readonly PictureShape[] | undefined; readonly filledRegions?: readonly string[] | undefined };

/** D42: a font file embedded in the package, in one face slot of its family. */
export type EmbeddedFont = { readonly family: string; readonly slot: "regular" | "italic"; readonly path: string; readonly data: Uint8Array };

export type LayoutSpec = { name: string; background: ThemeColour; placeholders: readonly TextPlaceholder[] };

export interface DeckWriter {
  /** Sets the slide size in inches. */
  setSlideSize(width: number, height: number): void;
  setTheme(theme: DeckTheme): void;
  defineLayout(layout: LayoutSpec): void;
  /** Embeds a whole font file, so the file shows the theme fonts on a machine that does not have them. */
  embedFont(font: EmbeddedFont): void;
  /**
   * Adds a slide on a defined layout. Keys are placeholder names; each value
   * is the placeholder's paragraphs. Shapes before come ahead of the
   * placeholder text, shapes after follow it; charts are drawn last, in order.
   * notes, if any, are the slide's speaker notes as written (D11, #66).
   */
  addSlide(layout: string, text: Readonly<Record<string, readonly SlideParagraph[]>>, charts?: readonly BarChartSpec[], shapes?: SlideShapes, notes?: string): void;
  toBytes(): Promise<Uint8Array>;
}
