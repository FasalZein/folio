// #43: the tile grid slide in PowerPoint: each big number tile and each card
// is a native shape that holds its own text, placed by the grid rules of
// src/tile-grid-boxes.ts.
import type { Nodes } from "mdast";
import type { FilledRegion, Slide } from "./deck";
import type { PictureShape, ShapeParagraph, SlideParagraph, TextRun, TextShape, ThemeColour, DeckTheme } from "./deck-writer";
import { BENTO_TILES, blockBoxes, cardGridBoxes, statRowBoxes } from "./tile-grid-boxes";
import { LEAD_NUMBER_SCALE, statRow } from "./components/stat-row";
import { card } from "./components/card";
import { grid as gridComponent } from "./components/grid";
import { regionsOf, type GridBox, type Region, type SlideLayoutName } from "./slide-layouts";
import { bodySizePt, lengthPt, type Style } from "./style";
import { isComponent, paragraphRuns, plainLines, plainRuns, regionParagraphs, type StatItem } from "./deck-pptx-text";
import { titleLabelShapes } from "./deck-pptx-label";
import { regionPicture, cardOf, GRID_PER_PT, inches, paragraph, ROLE_COLOUR, roleType, wrappedLines, type Fill, type Measure, type Notice, type SlideContent, type TileContext } from "./deck-pptx-type";

type StatTile = StatItem & { fill?: Fill | undefined; lead?: boolean | undefined };

/**
 * A big number tile (src/components/stat-row.ts tilesCss): the label at the
 * top, the number and the caption at the foot. One shape holds all three; the
 * room above the number puts it at the foot, as the HTML's free row does.
 * footPt is the room under the number: the tile's own caption in the bento;
 * in a row of tiles the tallest caption of the row, because the HTML's tiles
 * share their rows (a subgrid), so the numbers of one row stay level.
 */
function tileShape(name: string, item: StatTile, box: GridBox, padding: number, footPt: number, ctx: TileContext): TextShape {
  const { style, theme, measure, grid } = ctx;
  const fill = item.fill ?? "card";
  const panel = fill === "panel";
  const label = roleType("label", style, theme);
  const value = roleType("number", style, theme, item.lead === true ? LEAD_NUMBER_SCALE : 1);
  const caption = roleType("body", style, theme);
  const widthPt = (box.width - 2 * padding) / GRID_PER_PT;
  const innerPt = (box.height - 2 * padding) / GRID_PER_PT;
  const captionGapPt = grid(style.roles["space-2"]) / GRID_PER_PT;
  const labelPt = wrappedLines(item.label, label, widthPt, measure) * label.lineSpacingPt;
  const labelGapPt = (grid(style.roles["space-6"]) + grid(style.roles["space-2"])) / GRID_PER_PT;
  const valueBeforePt = Math.max(labelGapPt, innerPt - labelPt - value.lineSpacingPt - footPt);
  const soft: ThemeColour = panel ? ROLE_COLOUR["panel-muted"] : ROLE_COLOUR.ink;
  return {
    name,
    box: inches(box),
    card: cardOf(fill, padding, ctx),
    align: "left",
    paragraphs: [
      paragraph(plainRuns(item.label), label, soft, 0),
      paragraph(plainRuns(item.value), value, panel ? ROLE_COLOUR["panel-ink"] : ROLE_COLOUR.ink, valueBeforePt),
      ...(item.caption === undefined ? [] : [paragraph(plainRuns(item.caption), caption, soft, captionGapPt)]),
    ],
  };
}

/** The room a tile's caption takes under its number, in points: the space-2 gap and its lines. */
function captionRoomPt(item: StatTile, box: GridBox, padding: number, ctx: TileContext): number {
  if (item.caption === undefined) return 0;
  const caption = roleType("body", ctx.style, ctx.theme);
  const widthPt = (box.width - 2 * padding) / GRID_PER_PT;
  return ctx.grid(ctx.style.roles["space-2"]) / GRID_PER_PT + wrappedLines(item.caption, caption, widthPt, ctx.measure) * caption.lineSpacingPt;
}

/** A stat in the plain or ruled variant (no fill): the value, then the label and the caption in muted. */
function plainStatShape(name: string, item: StatItem, box: GridBox, ctx: TileContext): TextShape {
  const { style, theme, grid } = ctx;
  const gapPt = grid(style.roles["space-1"]) / GRID_PER_PT;
  return {
    name,
    box: inches(box),
    card: undefined,
    align: "left",
    paragraphs: [
      paragraph(plainRuns(item.value), roleType("number", style, theme), ROLE_COLOUR.ink, 0),
      paragraph(plainRuns(item.label), roleType("label", style, theme), ROLE_COLOUR.muted, gapPt),
      ...(item.caption === undefined ? [] : [paragraph(plainRuns(item.caption), roleType("body", style, theme), ROLE_COLOUR.muted, gapPt)]),
    ],
  };
}

/** The runs of each line of a card's child: a paragraph or heading keeps its formatting; any other block is plain text, with a notice. */
function cardChildLines(child: Nodes, ctx: TileContext, line: number): TextRun[][] {
  if (child.type === "paragraph" || child.type === "heading") return [paragraphRuns(child)];
  return plainLines(child, ctx.style.variants, ctx.notice, child.position?.start.line ?? line, "card").map(plainRuns);
}

/**
 * A card (src/components/card.ts): its label, its heading and its text in
 * one filled shape, top aligned, a space-2 gap between them and space-4 more
 * under the label. A block in a card that is not a paragraph or a heading is
 * plain body text, with a notice.
 */
function cardShape(name: string, node: Nodes, box: GridBox, ctx: TileContext, line: number): TextShape {
  const { style, theme, grid } = ctx;
  const { fields, body } = node.type === "folioComponent" ? node.content : { fields: {}, body: [] };
  const fill = (fields.fill as Fill | undefined) ?? "card";
  const panel = fill === "panel";
  const ink: ThemeColour = panel ? ROLE_COLOUR["panel-ink"] : ROLE_COLOUR.ink;
  const gapPt = grid(style.roles["space-2"]) / GRID_PER_PT;
  const [first, ...rest] = body;
  const hasLabel = first?.type === "paragraph" && rest.some((child) => child.type === "heading");
  const paragraphs: ShapeParagraph[] = [];
  let before = 0;
  body.forEach((child, i) => {
    if (hasLabel && i === 0) {
      paragraphs.push(paragraph(paragraphRuns(child), roleType("label", style, theme), panel ? ROLE_COLOUR["panel-muted"] : ROLE_COLOUR.ink, 0));
      before = gapPt + grid(style.roles["space-4"]) / GRID_PER_PT;
      return;
    }
    // A card heading on a slide is in the body role, as the HTML draws it: the
    // deck's region rule (.region-body h3, src/deck-render.ts) comes after the
    // card's heading rule and wins.
    const type = roleType("body", style, theme);
    for (const runs of cardChildLines(child, ctx, line).filter((r) => r.length > 0)) {
      paragraphs.push(paragraph(runs, type, ink, paragraphs.length === 0 ? 0 : before));
      before = gapPt;
    }
  });
  return { name, box: inches(box), card: cardOf(fill, grid(style.roles["space-5"]), ctx), align: "left", paragraphs };
}


/** The source line of a block, or the fallback for a block with no position. */
const sourceLine = (block: Nodes, fallback: number) => block.position?.start.line ?? fallback;

/** A stat row's shapes in its box: one tile per item, or one plain stat per item. */
function statRowShapes(items: readonly StatTile[], box: GridBox, name: string, gutter: number, ctx: TileContext): TextShape[] {
  const { style, grid } = ctx;
  const tiles = style.variants.get(statRow.name) === "tiles";
  const boxes = statRowBoxes(box, items.length, tiles, gutter);
  // The bento pads its tiles by space-6, a row of tiles by space-5 (src/deck-render.ts, src/components/stat-row.ts).
  const bento = tiles && items.length === BENTO_TILES;
  const padding = grid(style.roles[bento ? "space-6" : "space-5"]);
  const feet = items.map((item, i) => captionRoomPt(item, boxes[i]!, padding, ctx));
  const rowFoot = Math.max(0, ...feet);
  if (!tiles) return items.map((item, i) => plainStatShape(`${name}-stat-${i + 1}`, item, boxes[i]!, ctx));
  return items.map((item, i) => tileShape(`${name}-tile-${i + 1}`, item, boxes[i]!, padding, bento ? feet[i]! : rowFoot, ctx));
}

/** A card grid's shapes in its box: one card shape per card, placed by its span. */
function gridShapes(content: { fields: Record<string, unknown>; body: Nodes[] }, box: GridBox, name: string, gutter: number, line: number, ctx: TileContext): TextShape[] {
  const cards = content.body.filter((child) => child.type === "folioComponent" && child.name === card.name);
  const spans = cards.map((node) => Number((node.type === "folioComponent" ? node.content.fields.span : undefined) ?? "1"));
  const boxes = cardGridBoxes(box, Number(content.fields.columns), spans, gutter);
  return cards.map((node, i) => cardShape(`${name}-card-${i + 1}`, node, boxes[i]!, ctx, line));
}

/** The shapes of one block of the tiles region in its box: a stat row's tiles, a grid's cards, or a text shape. */
function tileBlockShapes(block: Nodes, box: GridBox, index: number, region: FilledRegion<SlideLayoutName>, ctx: TileContext): TextShape[] {
  const { style, grid } = ctx;
  const gutter = grid(style.roles["grid-gutter"]);
  const name = `block-${index + 1}`;
  const line = sourceLine(block, region.line);
  if (block.type === "folioComponent" && block.name === statRow.name) return statRowShapes((block.content.fields as { items: StatTile[] }).items, box, name, gutter, ctx);
  if (block.type === "folioComponent" && block.name === gridComponent.name) return gridShapes(block.content, box, name, gutter, line, ctx);
  return [textBlockShape(block, box, name, `region "${region.name}"`, line, ctx)];
}

/** Any other block of the tiles region as one text shape: a paragraph keeps its formatting; any other block is plain text, with a notice. */
function textBlockShape(block: Nodes, box: GridBox, name: string, where: string, line: number, ctx: TileContext): TextShape {
  const body = roleType("body", ctx.style, ctx.theme);
  const lines: TextRun[][] = block.type === "paragraph" ? [paragraphRuns(block)] : plainLines(block, ctx.style.variants, ctx.notice, line, where).map(plainRuns);
  return { name, box: inches(box), card: undefined, align: "left", paragraphs: lines.filter((r) => r.length > 0).map((runs) => paragraph(runs, body, ROLE_COLOUR.ink, 0)) };
}



/**
 * #43: a tile grid slide. The title's label is a native text shape at the
 * right of the title, in the label role, drawn before the title so that it
 * reads first, as in the PDF. A tiles region that holds a stat row or a card
 * grid is native shapes, one per tile and per card; a tiles region of
 * paragraphs only stays in its placeholder, so the text fit check compares it.
 */
export function tileGridSlide(slide: Slide, style: Style, theme: DeckTheme, measure: Measure, notice: Notice): SlideContent {
  const remPt = bodySizePt(style);
  const ctx: TileContext = { style, theme, measure, notice, grid: (length) => lengthPt(length, remPt) * GRID_PER_PT };
  const text: Record<string, SlideParagraph[]> = {};
  const before: TextShape[] = [];
  const after: TextShape[] = [];
  const filledRegions: string[] = [];
  const pictures: PictureShape[] = [];
  const boxes = new Map<string, Region>(regionsOf("tile-grid"));
  for (const region of slide.regions as FilledRegion<SlideLayoutName>[]) {
    const box = boxes.get(region.name)!.box;
    const picture = regionPicture(region, box, style);
    if (picture !== undefined) {
      pictures.push(picture);
      filledRegions.push(region.name);
      continue;
    }
    const { labels, shapes } = titleLabelShapes("tile-grid", region, box, ctx);
    before.push(...shapes);
    if (region.name === "tiles" && region.body.some((block) => isComponent(block, statRow.name) || isComponent(block, gridComponent.name))) {
      const blockBoxList = blockBoxes(box, region.body.length, ctx.grid(style.roles["grid-gutter"]));
      region.body.forEach((block, i) => after.push(...tileBlockShapes(block, blockBoxList[i]!, i, region, ctx)));
      filledRegions.push(region.name);
      continue;
    }
    const paragraphs = regionParagraphs({ ...region, body: region.body.filter((block) => !labels.includes(block)) }, style.variants, notice);
    if (paragraphs.length > 0) text[region.name] = paragraphs;
  }
  return { text, charts: [], shapes: { before, after, pictures, filledRegions } };
}

