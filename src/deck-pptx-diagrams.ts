// #44, D66: the timeline and the decision tree in PowerPoint, each one group
// of native shapes written from the diagram data and placed by
// src/diagram-boxes.ts, and the slide of every layout other than the chart
// and the tile grid.
import type { Nodes } from "mdast";
import type { FilledRegion, Slide } from "./deck";
import type { PictureShape, DeckTheme, DiagramGroup, LineShape, ShapeParagraph, SlideParagraph, TextShape, ThemeColour } from "./deck-writer";
import type { GridDiagram } from "./diagram";
import { drawnPoints, FLOW_LOOK, flowTexts, lineMiddle, type FlowDiagram, type FlowPoint } from "./flow-diagram";
import { flowStage, gridDiagramBoxes } from "./diagram-boxes";
import { timeline, timelineDiagram } from "./components/timeline";
import { decisionTree, slideFlowDiagram } from "./components/decision-tree";
import { regionsOf, type GridBox, type Region, type SlideLayoutName } from "./slide-layouts";
import type { TypeRoleName } from "./roles";
import { bodySizePt, lengthPt, type Style } from "./style";
import { plainRuns, regionParagraphs } from "./deck-pptx-text";
import { titleLabelShapes } from "./deck-pptx-label";
import { regionPicture, cardOf, GRID_PER_PT, inches, lineWidthPt, NO_INSETS, paragraph, POINTS_PER_INCH, ROLE_COLOUR, roleType, toInches, type Measure, type Notice, type SlideContent, type TileContext } from "./deck-pptx-type";




/** A diagram text as one paragraph in its type role, drawn at sizePt (a diagram scales its text, D66). */
function diagramParagraph(text: string, role: TypeRoleName, colour: ThemeColour, sizePt: number, ctx: TileContext): ShapeParagraph {
  const base = roleType(role, ctx.style, ctx.theme);
  return paragraph(plainRuns(text), roleType(role, ctx.style, ctx.theme, sizePt / base.sizePt), colour, 0);
}



/**
 * #44, D66: a timeline (or any grid diagram) as one group: the white card,
 * the quarter labels, then each phase's bar with its name and its notes, in
 * the reading order of the HTML (diagramTexts). The bar holds its name. A
 * name wider than its bar sits just after it, or just before it when the
 * card has no room after it (D80), in ink, as PLACE_NAMES places it in
 * Chrome: then it is a text box beside its bar, because LibreOffice does not
 * draw a shape's text outside the shape (an inset as wide as the bar hid it).
 */
function gridDiagramGroup(diagram: GridDiagram, region: GridBox, ctx: TileContext): DiagramGroup {
  const { style, theme, measure, grid } = ctx;
  const label = roleType("label", style, theme);
  const role = diagram.nodes[0]?.text.role ?? "body";
  const text = roleType(role, style, theme);
  const space = (name: "space-1" | "space-3" | "space-4" | "space-6") => grid(style.roles[name]);
  const boxes = gridDiagramBoxes(diagram, region, {
    padding: space("space-6"), rowGap: space("space-3"), pillPadding: space("space-4"), noteGap: space("space-1"),
    labelSize: label.sizePt * GRID_PER_PT, labelLine: label.lineSpacingPt * GRID_PER_PT,
    textSize: text.sizePt * GRID_PER_PT, textLineHeight: style.roles[role]["line-height"],
  });
  const textPt = boxes.textSize / GRID_PER_PT;
  const shapes: TextShape[] = [{ name: "card", box: inches(region), card: cardOf("card", 0, ctx), align: "left", paragraphs: [] }];
  diagram.labels.forEach((l, i) => shapes.push({ name: `label-${i + 1}`, box: inches(boxes.labels[i]!), card: undefined, align: "left", wrap: false, textBox: true, paragraphs: [diagramParagraph(l.text.text, l.text.role, ROLE_COLOUR[l.text.colour], roleType(l.text.role, style, theme).sizePt, ctx)] }));
  const sidePad = space("space-6");
  const outsideGap = space("space-3");
  const innerEnd = boxes.inner.x + boxes.inner.width;
  diagram.nodes.forEach((node, i) => {
    const { pill, notes } = boxes.nodes[i]!;
    const name = diagramParagraph(node.text.text, node.text.role, ROLE_COLOUR[node.text.colour], textPt, ctx);
    const words = lineWidthPt(node.text.text, roleType(node.text.role, style, theme, textPt / roleType(node.text.role, style, theme).sizePt), measure) * GRID_PER_PT;
    const radius = toInches(pill.height / 2);
    const fill = ROLE_COLOUR[node.fill];
    const bar = { name: `bar-${i + 1}`, box: inches(pill), align: "left", valign: "middle", wrap: false } as const;
    if (words + 2 * sidePad <= pill.width) shapes.push({ ...bar, card: { fill, radius, insets: { left: toInches(sidePad), top: 0, right: toInches(sidePad), bottom: 0 } }, paragraphs: [name] });
    else {
      const ink = { ...name, colour: ROLE_COLOUR.ink };
      const afterFits = pill.x + pill.width + outsideGap + words <= innerEnd;
      const beforeFits = pill.x - outsideGap - words >= boxes.inner.x;
      const after = afterFits || (!beforeFits && innerEnd - (pill.x + pill.width) >= pill.x - boxes.inner.x);
      const x = after ? pill.x + pill.width + outsideGap : pill.x - outsideGap - words;
      shapes.push({ ...bar, card: { fill, radius, insets: NO_INSETS }, paragraphs: [] });
      shapes.push({ name: `bar-${i + 1}-name`, box: inches({ x, y: pill.y, width: words, height: pill.height }), card: undefined, align: after ? "left" : "right", valign: "middle", wrap: false, textBox: true, paragraphs: [ink] });
    }
    node.notes.forEach((note, j) => {
      const box = notes[j]!;
      shapes.push({ name: `bar-${i + 1}-note-${j + 1}`, box: inches({ ...box, x: box.x + sidePad, width: box.width - 2 * sidePad }), card: undefined, align: "left", textBox: true, paragraphs: [diagramParagraph(note.text, note.role, ROLE_COLOUR[note.colour], roleType(note.role, style, theme).sizePt, ctx)] });
    });
  });
  return { name: "timeline-diagram", box: inches(region), lines: [], shapes };
}

/** A line label's pill around its words (FLOW_DIAGRAM_CSS .flow-label), as shares of the label size. */
const LABEL_PADDING = { block: 0.15, inline: 0.7 } as const;

/**
 * #44, D66, D90: a decision tree (a flow diagram) as one group: its lines,
 * then each node and the labels of the lines that leave it, in the reading
 * order of the HTML (flowTexts). The stage fills the region in width or in
 * height; node text scales with it, label text keeps the label role. Lines
 * start where the HTML draws them and end at the arrow tip, not glued.
 */
function flowDiagramGroup(diagram: FlowDiagram, region: GridBox, ctx: TileContext): DiagramGroup {
  const { style, theme, measure } = ctx;
  const { stage, unit, at } = flowStage(diagram, region);
  const remPt = bodySizePt(style);
  const point = (p: FlowPoint) => {
    const g = at(p);
    return { x: toInches(g.x), y: toInches(g.y) };
  };
  const lines: LineShape[] = diagram.lines.map((line, i) => ({ name: `line-${i + 1}`, points: drawnPoints(line).map(point), colour: ROLE_COLOUR[FLOW_LOOK.line], widthPt: lengthPt(style.roles["line-weight"], remPt), arrow: line.arrow }));
  const nodePt = (diagram.textUnits * unit) / GRID_PER_PT;
  const label = roleType("label", style, theme);
  const radius = lengthPt(style.roles["radius-card"], remPt) / POINTS_PER_INCH;
  const shapes = flowTexts(diagram).map((text, i): TextShape => {
    if (text.kind === "node") {
      const { box, kind, lines: words, id } = text.node;
      const look = FLOW_LOOK.node[kind];
      const corner = at(box);
      return {
        name: `node-${id}`,
        box: inches({ x: corner.x, y: corner.y, width: box.width * unit, height: box.height * unit }),
        card: { fill: ROLE_COLOUR[look.fill], radius, insets: NO_INSETS },
        align: diagram.layout === "columns" ? "left" : "center",
        valign: "middle",
        wrap: false,
        paragraphs: words.map((line) => diagramParagraph(line, FLOW_LOOK.nodeRole, ROLE_COLOUR[look.text], nodePt, ctx)),
      };
    }
    const centre = at(lineMiddle(diagram.lines[text.label.line]!));
    const padBlock = LABEL_PADDING.block * label.sizePt * GRID_PER_PT;
    const padInline = LABEL_PADDING.inline * label.sizePt * GRID_PER_PT;
    const width = lineWidthPt(text.label.text, label, measure) * GRID_PER_PT + 2 * padInline;
    const height = label.lineSpacingPt * GRID_PER_PT + 2 * padBlock;
    const insets = { left: toInches(padInline), top: toInches(padBlock), right: toInches(padInline), bottom: toInches(padBlock) };
    return {
      name: `label-${i + 1}`,
      box: inches({ x: centre.x - width / 2, y: centre.y - height / 2, width, height }),
      card: { fill: ROLE_COLOUR[FLOW_LOOK.label.fill], radius: toInches(height / 2), insets },
      align: "center",
      valign: "middle",
      wrap: false,
      textBox: true,
      paragraphs: [paragraph(plainRuns(text.label.text), label, ROLE_COLOUR[FLOW_LOOK.label.text], 0)],
    };
  });
  return { name: "decision-tree-diagram", box: inches(stage), lines, shapes };
}

/** #44: the group of a diagram block, or none for any other block. */
function diagramGroupOf(block: Nodes, region: GridBox, ctx: TileContext): DiagramGroup | undefined {
  if (block.type !== "folioComponent") return undefined;
  if (block.name === timeline.name) return gridDiagramGroup(timelineDiagram(block.content.fields as Parameters<typeof timelineDiagram>[0]), region, ctx);
  if (block.name === decisionTree.name) return flowDiagramGroup(slideFlowDiagram(String(block.content.fields.flow)), region, ctx);
  return undefined;
}

/**
 * #74: PowerPoint's Selection Pane, and pptx-ts's duplicate-name check, read
 * each shape name once per slide, group children included, but a diagram
 * names its shapes within itself (line-1, node-<id>). On a slide with two or
 * more diagrams each group takes its place number on the slide, and its lines
 * and shapes take the group's name before theirs. A slide with one diagram
 * keeps the plain names.
 */
function slideUniqueNames(groups: readonly DiagramGroup[]): readonly DiagramGroup[] {
  if (groups.length < 2) return groups;
  return groups.map((group, i) => {
    const name = `${group.name}-${i + 1}`;
    const inGroup = <T extends { readonly name: string }>(shape: T): T => ({ ...shape, name: `${name}-${shape.name}` });
    return { ...group, name, lines: group.lines.map(inGroup), shapes: group.shapes.map(inGroup) };
  });
}

/**
 * #44: a slide of any other layout. A timeline or a decision tree is one
 * group of native shapes in its region (D66); the title's label on the
 * timeline layout is a native text shape, as on the tile grid; every other
 * block fills its placeholder.
 */
export function regionSlide(slide: Slide, style: Style, theme: DeckTheme, measure: Measure, notice: Notice): SlideContent {
  const remPt = bodySizePt(style);
  const ctx: TileContext = { style, theme, measure, notice, grid: (length) => lengthPt(length, remPt) * GRID_PER_PT };
  const text: Record<string, SlideParagraph[]> = {};
  const before: TextShape[] = [];
  const groups: DiagramGroup[] = [];
  const filledRegions: string[] = [];
  const pictures: PictureShape[] = [];
  const boxes = new Map<string, Region>(regionsOf(slide.layout) as [string, Region][]);
  for (const region of slide.regions as FilledRegion<SlideLayoutName>[]) {
    const box = boxes.get(region.name)!.box;
    const picture = regionPicture(region, box, style);
    if (picture !== undefined) {
      pictures.push(picture);
      filledRegions.push(region.name);
      continue;
    }
    const { labels, shapes } = titleLabelShapes(slide.layout, region, box, ctx);
    before.push(...shapes);
    const native = region.body.filter((block) => {
      const group = diagramGroupOf(block, box, ctx);
      if (group !== undefined) groups.push(group);
      return group !== undefined;
    });
    const paragraphs = regionParagraphs({ ...region, body: region.body.filter((block) => !labels.includes(block) && !native.includes(block)) }, style.variants, notice);
    if (paragraphs.length > 0) text[region.name] = paragraphs;
    // A region that holds text as well keeps its placeholder, drawn before the group.
    else if (native.length > 0) filledRegions.push(region.name);
  }
  return { text, charts: [], shapes: { before, after: [], groups: slideUniqueNames(groups), pictures, filledRegions } };
}

