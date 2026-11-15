// The label of a title region in PowerPoint (D77, #43, #44): a native text
// shape that the tile grid slide and the timeline slide draw before their
// title. #74: moved out of src/deck-pptx-type.ts, so that the type module and
// the text module do not import each other.
import type { Nodes } from "mdast";
import type { FilledRegion } from "./deck";
import type { TextShape } from "./deck-writer";
import { label } from "./components/label";
import type { GridBox, SlideLayoutName } from "./slide-layouts";
import { blockParagraphs, isComponent, plainRuns } from "./deck-pptx-text";
import { GRID_PER_PT, inches, paragraph, ROLE_COLOUR, roleType, trackedWidthPt, type TileContext } from "./deck-pptx-type";

/** Room left and right of a label's words for the bracket lines of the bracket variant, in grid units. */
const LABEL_SIDE_ROOM = "space-3";
/** Allows for the label's weight: the words are measured with the regular font file. */
const LABEL_WIDTH_ALLOWANCE = 1.15;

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
