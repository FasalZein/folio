// The shared steps of the PowerPoint deck writer (D41, D43, #79): the slide
// geometry, the theme and its colour slot of each colour role, a type role's
// settings on a slide, the tracked line width and line wrap, and the shapes
// every slide kind uses (a filled card, a paragraph).
import type { Nodes } from "mdast";
import type { PictureShape, Box, Card, DeckTheme, ShapeParagraph, TextRun, ThemeColour, ThemeFont, BarChartSpec, SlideParagraph, SlideShapes } from "./deck-writer";
import { FIXED_COLOUR_ROLES } from "./deck-writer";
import type { ColourRole } from "./diagram";
import { FolioError } from "./errors";
import { wrappedLineCount } from "./text-fit";
import { STAGE, type GridBox, type Region } from "./slide-layouts";
import type { RoleName, TypeRoleName } from "./roles";
import { bodySizePt, lengthPt, type Style } from "./style";
import { FILLS } from "./components/card";
import { containedBox, pictureOf } from "./picture";

/** A style value the PowerPoint file cannot hold. */
export class PowerPointError extends FolioError {}

/** PowerPoint's 16:9 slide: 13.333 by 7.5 inches. */
export const SLIDE_WIDTH_IN = 40 / 3;
/** Grid units per inch: the 1920-unit stage spans the slide width, so 144. */
export const GRID_PER_INCH = STAGE.width / SLIDE_WIDTH_IN;


/** Type roles drawn in the theme heading font when the title and body families are one family; every other type role uses the body font then. */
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


/**
 * D122: the theme font of a type role, by its family: the heading font when it
 * is the title family, the body font when it is the body family. A layout
 * names a font only by reference, so a third family fails. When the title and
 * body families are one family, HEADING_ROLES picks the slot.
 */
export function themeFontOf(role: TypeRoleName, style: Style, theme: DeckTheme): ThemeFont {
  const roleFamily = style.roles[role].family;
  const preferred: ThemeFont = HEADING_ROLES.has(role) ? "heading" : "body";
  if (roleFamily === (preferred === "heading" ? theme.headingFont : theme.bodyFont)) return preferred;
  if (roleFamily === theme.headingFont) return "heading";
  if (roleFamily === theme.bodyFont) return "body";
  throw new PowerPointError(`style ${style.name}: role ${role} uses the font "${roleFamily}", but a slide can use only the title family "${theme.headingFont}" (the PowerPoint heading font) or the body family "${theme.bodyFont}" (the PowerPoint body font)`);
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

/** The lowest CSS weight drawn bold in PowerPoint, in native shapes and placeholders alike (D123): PowerPoint has regular and bold only (Gulf's label is 650). */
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

/** Reports, by source line, a block that the PowerPoint file holds only as plain text. */
export type Notice = (line: number, reason: string) => void;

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

/**
 * D110, D111: the native picture of a region that holds one picture alone
 * (parseDeck allows no other block beside it), placed whole inside the
 * region as the HTML places it (src/deck-render.ts); or none.
 */
export function regionPicture(region: { name: string; body: readonly Nodes[] }, box: GridBox, style: Style): PictureShape | undefined {
  const picture = region.body.length === 1 ? pictureOf(region.body[0]!) : undefined;
  if (picture === undefined) return undefined;
  const radius = lengthPt(style.roles["radius-card"], bodySizePt(style)) / POINTS_PER_INCH;
  return { name: `${region.name}-picture`, box: inches(containedBox(picture, box)), src: picture.src, description: picture.description, radius };
}
export const NO_INSETS = { left: 0, top: 0, right: 0, bottom: 0 } as const;
