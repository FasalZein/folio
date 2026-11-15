// The shared steps of the PowerPoint deck writer (D41, D43, #79): the slide
// geometry, the theme and its colour slot of each colour role, a type role's
// settings on a slide, the tracked line width and line wrap, and the shapes
// every slide kind uses (a filled card, a paragraph, the title's label).
import type { Box, Card, DeckTheme, ShapeParagraph, TextRun, TextShape, ThemeColour, ThemeFont, BarChartSpec, SlideParagraph, SlideShapes } from "./deck-writer";
import { FIXED_COLOUR_ROLES } from "./deck-writer";
import type { ColourRole } from "./diagram";
import { FolioError } from "./errors";
import { wrappedLineCount } from "./text-fit";
import { STAGE, type GridBox, type Region, type SlideLayoutName } from "./slide-layouts";
import type { RoleName, TypeRoleName } from "./roles";
import { bodySizePt, lengthPt, type Style } from "./style";
import type { Notice } from "./deck-pptx-text";
import { blockParagraphs, isComponent, plainRuns } from "./deck-pptx-text";
import type { Nodes } from "mdast";
import type { FilledRegion } from "./deck";
import { FILLS } from "./components/card";
import { label } from "./components/label";

/** A style value the PowerPoint file cannot hold. */
export class PowerPointError extends FolioError {}

/** PowerPoint's 16:9 slide: 13.333 by 7.5 inches. */
export const SLIDE_WIDTH_IN = 40 / 3;
/** Grid units per inch: the 1920-unit stage spans the slide width, so 144. */
export const GRID_PER_INCH = STAGE.width / SLIDE_WIDTH_IN;


/** Type roles drawn in the theme heading font; every other type role uses the body font. */
export const HEADING_ROLES: ReadonlySet<TypeRoleName> = new Set(["display", "title", "heading"]);

/**
 * D41, D76: the theme colour slot of each colour role the slides draw with.
 * themeFromStyle fills the slots from this map, and every shape, chart and
 * diagram names its colour through it, so each slot is set in one place.
 */
export const ROLE_COLOUR = { ink: "tx1", paper: "bg1", panel: "tx2", card: "bg2", accent: "accent1", tile: "accent2", muted: "accent3", line: "accent4", "panel-muted": "accent5", "panel-ink": "accent6" } as const satisfies Partial<Record<RoleName, ThemeColour>>;

/** The scheme slot a theme colour names: the text and background colours are dark and light 1 and 2. */
const SCHEME_SLOT: Partial<Record<ThemeColour, keyof DeckTheme["colours"]>> = { tx1: "dk1", bg1: "lt1", tx2: "dk2", bg2: "lt2" };


/**
 * D41, D76: all twelve colour slots and both fonts from the style's roles.
 * The slots carry the surface and text roles; status and evidence values go
 * with the theme as fixed colours, not as slots.
 */
export function themeFromStyle(style: Style): DeckTheme {
  const r = style.roles;
  return {
    colours: {
      ...(Object.fromEntries(Object.entries(ROLE_COLOUR).map(([role, colour]) => [SCHEME_SLOT[colour] ?? colour, r[role as keyof typeof ROLE_COLOUR]])) as Omit<DeckTheme["colours"], "hlink" | "folHlink">),
      hlink: r.accent,
      folHlink: r.muted,
    },
    fixedColours: Object.fromEntries(FIXED_COLOUR_ROLES.map((role) => [role, r[role]])) as DeckTheme["fixedColours"],
    headingFont: r.title.family,
    bodyFont: r.body.family,
  };
}


/** The theme font of a type role. A layout names a font only by reference, so the role's family must be that theme font. */
export function themeFontOf(role: TypeRoleName, style: Style, theme: DeckTheme): ThemeFont {
  const font: ThemeFont = HEADING_ROLES.has(role) ? "heading" : "body";
  const family = font === "heading" ? theme.headingFont : theme.bodyFont;
  const roleFamily = style.roles[role].family;
  if (roleFamily !== family) {
    throw new PowerPointError(`style ${style.name}: role ${role} uses the font "${roleFamily}", but the PowerPoint ${font} font is "${family}" (from role ${font === "heading" ? "title" : "body"}); a slide can use only those two`);
  }
  return font;
}

export const inches = (box: GridBox) => ({ x: box.x / GRID_PER_INCH, y: box.y / GRID_PER_INCH, w: box.width / GRID_PER_INCH, h: box.height / GRID_PER_INCH });

/**
 * A role's tracking (CSS letter-spacing) on a slide, in points. As in the
 * HTML (src/deck-render.ts): em follows the scaled font size; any other length
 * is its print value times the slide type scale.
 */
export function trackingPt(tracking: string, sizePt: number, remPt: number, scale: number): number {
  if (tracking.endsWith("em") && !tracking.endsWith("rem")) return Number(tracking.slice(0, -2)) * sizePt;
  return lengthPt(tracking, remPt) * scale;
}

/** Points per inch: a placeholder box is in inches. */
export const POINTS_PER_INCH = 72;
/** Grid units per point: 2. */
export const GRID_PER_PT = GRID_PER_INCH / POINTS_PER_INCH;


/** A placeholder box of a layout: its region's role and box, and the colour and card it is drawn with. */
export type TextBoxSpec = Region & { readonly colour: ThemeColour; readonly card?: Card | undefined };

/** What a slide kind's content is: the text of each placeholder, the native charts and the native shapes. */
export type SlideContent = { text: Record<string, SlideParagraph[]>; charts: BarChartSpec[]; shapes?: SlideShapes };

/** A type role's settings on a slide, in points (D73: the print size times the slide type scale), times factor; bold when its weight is. */
export type RoleType = { font: ThemeFont; sizePt: number; lineSpacingPt: number; charSpacingPt: number; bold: boolean };

/** The lowest CSS weight drawn bold in a native shape: PowerPoint has regular and bold only (Gulf's label is 650). */
export const BOLD_FROM_WEIGHT = 600;

export function roleType(name: TypeRoleName, style: Style, theme: DeckTheme, factor = 1): RoleType {
  const role = style.roles[name];
  const scale = style.roles["slide-type-scale"];
  const remPt = bodySizePt(style);
  const sizePt = lengthPt(role.size, remPt) * scale * factor;
  return { font: themeFontOf(name, style, theme), sizePt, lineSpacingPt: sizePt * role["line-height"], charSpacingPt: trackingPt(role.tracking, sizePt, remPt, scale), bold: Number(role.weight) >= BOLD_FROM_WEIGHT };
}


/** The width of one line of text in a type, in points: the measured words and the letter spacing after every character. */
export const trackedWidthPt = (text: string, type: RoleType, measure: Measure): number => measure(text, type.sizePt) + type.charSpacingPt * [...text].length;

/** The number of lines a text takes in a width, as the text fit prediction breaks it: what the room above a tile's number allows for. */
export const wrappedLines = (text: string, type: RoleType, widthPt: number, measure: Measure): number => wrappedLineCount(text, (line) => trackedWidthPt(line, type, measure) <= widthPt);


/** Bold value labels are measured with the regular font file; this allows for the wider bold letters. */
export const BOLD_ALLOWANCE = 1.1;

/** Measures a text in the body font, in points. */
export type Measure = (text: string, sizePt: number) => number;

/** The width of one line of text in a type, in points, allowing for bold letters measured with the regular font file. */
export const lineWidthPt = (text: string, type: RoleType, measure: Measure) => trackedWidthPt(text, type, measure) * (type.bold ? BOLD_ALLOWANCE : 1);

/** A card's or a tile's fill (src/components/card.ts fillRules): card, tile, or the panel; each is a colour role. */
export type Fill = (typeof FILLS)[number];

/** What the shapes of a tile grid slide are built from. Lengths are in grid units. */
export type TileContext = { style: Style; theme: DeckTheme; measure: Measure; notice: Notice; grid: (length: string) => number };

export function paragraph(runs: readonly TextRun[], type: RoleType, colour: ThemeColour, spaceBeforePt: number): ShapeParagraph {
  const { bold, ...rest } = type;
  return { runs: bold ? runs.map((run) => ({ ...run, bold: true })) : runs, ...rest, colour, spaceBeforePt };
}

export function cardOf(fill: Fill, padding: number, ctx: TileContext): Card {
  const inset = padding / GRID_PER_INCH;
  return { fill: ROLE_COLOUR[fill], radius: lengthPt(ctx.style.roles["radius-card"], bodySizePt(ctx.style)) / POINTS_PER_INCH, insets: { left: inset, top: inset, right: inset, bottom: inset } };
}


export const toInches = (grid: number) => grid / GRID_PER_INCH;
export const NO_INSETS = { left: 0, top: 0, right: 0, bottom: 0 } as const;

/** Room left and right of a label's words for the bracket lines of the bracket variant, in grid units. */
export const LABEL_SIDE_ROOM = "space-3";
/** Allows for the label's weight: the words are measured with the regular font file. */
export const LABEL_WIDTH_ALLOWANCE = 1.15;

/** The label of a title region (D77): one line in the label role, right aligned at the top right of the region, as the HTML floats it. */
function labelShape(words: string, region: GridBox, ctx: TileContext): TextShape {
  const type = roleType("label", ctx.style, ctx.theme);
  const wordsPt = trackedWidthPt(words, type, ctx.measure) * LABEL_WIDTH_ALLOWANCE;
  const width = Math.min(region.width, wordsPt * GRID_PER_PT + 2 * ctx.grid(ctx.style.roles[LABEL_SIDE_ROOM]));
  const box: GridBox = { x: region.x + region.width - width, y: region.y, width, height: type.lineSpacingPt * GRID_PER_PT };
  return { name: "label", box: inches(box), card: undefined, align: "right", paragraphs: [paragraph(plainRuns(words), type, ROLE_COLOUR.ink, 0)] };
}

/** D77: the layouts whose title region draws its label as a native text shape (#43, #44); on every other layout a label stays plain text, with a notice. */
const LABEL_LAYOUTS: ReadonlySet<SlideLayoutName> = new Set(["tile-grid", "timeline"]);

/** The labels of a region on a layout, and their native shapes, which are drawn before the title so that they read first, as in the PDF. */
export function titleLabelShapes(layout: SlideLayoutName, region: FilledRegion<SlideLayoutName>, box: GridBox, ctx: TileContext): { labels: Nodes[]; shapes: TextShape[] } {
  const labels = LABEL_LAYOUTS.has(layout) && region.name === "title" ? region.body.filter((block) => isComponent(block, label.name)) : [];
  return { labels, shapes: labels.map((block) => labelShape(blockParagraphs(block, ctx.style.variants).join(" ").trim(), box, ctx)) };
}
