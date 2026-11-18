import PptxTs from "pptx-ts";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import type { BarChartSpec, Card, DeckTheme, DeckWriter, DiagramGroup, EmbeddedFont, LayoutSpec, LineShape, SlideParagraph, TextPlaceholder, TextShape, ThemeFont } from "./deck-writer";
import { toEot } from "./eot";
import { FolioError } from "./errors";

// The pptx-ts 5.0.0 adapter of the writer interface (D43): the only module that
// imports pptx-ts. Ideas from the PowerPoint spike (spike/pptx/NOTE.md); the
// pipeline does not import spike code.

// The theme font references in DrawingML: +mj-lt is the major (heading) font, +mn-lt the minor (body) font.
const THEME_FONT_REF: Record<ThemeFont, string> = { heading: "+mj-lt", body: "+mn-lt" };

/**
 * D42, #61: PowerPoint pair-kerns a run only at or above its kern size; the
 * pptx-ts master says 12 pt, and pptx-ts writes kern="0" (no kerning) on a run
 * with letter spacing. Chrome kerns text of every size, tracked or not, and
 * the text fit prediction (src/text-fit.ts) kerns every run. So every run says
 * it is kerned from 1 pt up, which no slide text is below.
 */
const KERN_FROM_PT = 1;

/** pptx-ts names the stage size it is given; this is that name. */
const SLIDE_SIZE_NAME = "STAGE";

function placeholderOptions(p: TextPlaceholder) {
  return {
    name: p.name,
    idx: p.idx,
    type: p.kind,
    ...p.box,
    // D42: zero insets, but inside a card.
    margin: p.card === undefined ? 0 : cardMargin(p.card),
    ...(p.card === undefined ? {} : { fill: { color: p.card.fill }, shape: "roundRect" as const, rectRadius: p.card.radius }),
    fontFace: THEME_FONT_REF[p.font],
    fontSize: p.sizePt,
    lineSpacing: p.lineSpacingPt,
    charSpacing: p.charSpacingPt,
    kerning: KERN_FROM_PT,
    // pptx-ts writes no autofit element for "none"; noAutofit below makes it explicit.
    fit: "none" as const,
    color: p.colour,
    valign: "top" as const,
    // The pptx-ts master text styles centre titles and put bullets on body
    // text; a region is left-aligned plain text in both renderers.
    align: "left" as const,
    bullet: false,
  };
}

/**
 * A card's text insets as pptx-ts reads a margin list: top, right, bottom,
 * left (resolveInsetsEmu in pptx-ts 5.0.0). #44: the order was left, right,
 * bottom, top before; no card had unequal insets that showed it.
 */
const cardMargin = (card: Card): [number, number, number, number] => [card.insets.top, card.insets.right, card.insets.bottom, card.insets.left];

/**
 * #43: the runs and options of a native text shape. Each run carries its
 * paragraph's type; the first run of a paragraph carries its line spacing and
 * the room above it (pptx-ts takes paragraph settings from a paragraph's runs).
 */
function shapeText(shape: TextShape) {
  const runs = shape.paragraphs.flatMap((p, i) =>
    p.runs.map((run, j) => ({
      text: run.text,
      options: {
        // !== and not <: lizard 1.24.1 (scripts/crap.ts) reads `i < expr` as a generic type and loses the function end.
        breakLine: i !== shape.paragraphs.length - 1 && j === p.runs.length - 1,
        softBreakBefore: run.lineBreakBefore,
        fontFace: THEME_FONT_REF[p.font],
        fontSize: p.sizePt,
        color: run.colour ?? p.colour,
        charSpacing: p.charSpacingPt,
        kerning: KERN_FROM_PT,
        lineSpacing: p.lineSpacingPt,
        paraSpaceBefore: p.spaceBeforePt,
        bold: run.bold,
        italic: run.italic,
        align: shape.align,
        ...(run.link === undefined ? {} : { hyperlink: { url: run.link } }),
      },
    })),
  );
  const options = {
    objectName: shape.name,
    ...shape.box,
    margin: shape.card === undefined ? 0 : cardMargin(shape.card),
    ...(shape.card === undefined ? {} : { fill: { color: shape.card.fill }, shape: "roundRect" as const, rectRadius: shape.card.radius }),
    fit: "none" as const,
    valign: shape.valign ?? ("top" as const),
    align: shape.align,
    bullet: false,
    ...(shape.wrap === false ? { wrap: false } : {}),
    ...(shape.textBox === true ? { isTextBox: true } : {}),
  };
  return { runs, options };
}

/**
 * A custom geometry path needs a box with a width and a height, so a straight
 * line's box is at least this long on each side: one stage pixel, in inches.
 */
const MIN_LINE_EXTENT_IN = 1 / 144;

/**
 * #44: a diagram line as an open freeform (custom geometry, no fill) in the
 * box of its points; its path points are relative to that box. A freeform
 * takes a line end arrowhead and keeps each point editable.
 */
function lineShape(line: LineShape) {
  const xs = line.points.map((p) => p.x);
  const ys = line.points.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  const w = Math.max(MIN_LINE_EXTENT_IN, Math.max(...xs) - x);
  const h = Math.max(MIN_LINE_EXTENT_IN, Math.max(...ys) - y);
  const points = line.points.map((p, i) => ({ x: p.x - x, y: p.y - y, ...(i === 0 ? { moveTo: true } : {}) }));
  return {
    shape: {
      type: "custGeom" as const,
      options: { objectName: line.name, x, y, w, h, points, fill: { type: "none" as const }, line: { color: line.colour, width: line.widthPt, ...(line.arrow ? { endArrowType: "triangle" as const } : {}) } },
    },
  };
}

/** #44: the children and options of a diagram's group: its lines first, then its shapes in reading order. */
function groupOf(group: DiagramGroup) {
  const children = [
    ...group.lines.map(lineShape),
    ...group.shapes.map((shape) => {
      // A shape with no text (the timeline's card) is a plain shape: pptx-ts writes an empty text run in literal black.
      if (shape.paragraphs.length === 0 && shape.card !== undefined) {
        return { shape: { type: "roundRect" as const, options: { objectName: shape.name, ...shape.box, fill: { color: shape.card.fill }, rectRadius: shape.card.radius } } };
      }
      const { runs, options } = shapeText(shape);
      return { text: { text: runs, options } };
    }),
  ];
  return { children, options: { objectName: group.name, ...group.box } };
}

/**
 * The value of a fixed colour role, without the "#". The role type keeps a
 * literal out at compile time; this check keeps one out that a cast lets in.
 */
function fixedColour(theme: DeckTheme | undefined, role: string): string {
  if (theme === undefined) throw new FolioError("the deck writer has no theme yet: call setTheme before addSlide");
  if (!Object.hasOwn(theme.fixedColours, role)) throw new FolioError(`not a status or evidence role: ${role}`);
  return theme.fixedColours[role as keyof DeckTheme["fixedColours"]].replace(/^#/, "");
}

/**
 * The runs of the paragraphs: the last run of each paragraph but the last
 * ends its paragraph. A coloured paragraph's run carries its fixed colour; a
 * run with formatting carries its bold, italic and link target. In a bold
 * placeholder (D123) every run is bold.
 */
const paragraphRuns = (paragraphs: readonly SlideParagraph[], theme: DeckTheme | undefined, charSpacing: number, bold: boolean) =>
  paragraphs.flatMap((p, i) => {
    // !== and not <: lizard 1.24.1 (scripts/crap.ts) reads `i < expr` as a generic type and loses the function end.
    const breakLine = i !== paragraphs.length - 1;
    if (typeof p === "string") return [{ text: p, options: { breakLine, charSpacing, kerning: KERN_FROM_PT, bold } }];
    if ("colour" in p) return [{ text: p.text, options: { breakLine, charSpacing, kerning: KERN_FROM_PT, bold, color: fixedColour(theme, p.colour) } }];
    return p.runs.map((run, j) => ({
      text: run.text,
      options: { breakLine: breakLine && j === p.runs.length - 1, softBreakBefore: run.lineBreakBefore, charSpacing, kerning: KERN_FROM_PT, bold: bold || run.bold, italic: run.italic, ...(run.colour === undefined ? {} : { color: run.colour }), ...(run.link === undefined ? {} : { hyperlink: { url: run.link } }) },
    }));
  });

/**
 * The pptx-ts options of a native bar chart. Every chart colour and font is
 * set, the hidden value axis's too: pptx-ts writes its own literal defaults
 * (black, Arial) for any it is not given (spike/pptx/NOTE.md, finding 19).
 */
function barChartOptions(c: BarChartSpec) {
  const font = THEME_FONT_REF[c.font];
  const text = { color: c.colours.text, fontFace: font, fontSize: c.sizePt };
  return {
    type: "bar" as const,
    barDir: "bar" as const,
    ...c.box,
    chartColors: [c.colours.bar],
    barGapWidthPct: c.gapWidthPct,
    // The first category is the top bar.
    catAxisOrientation: "maxMin" as const,
    catAxisLabelColor: text.color, catAxisLabelFontFace: text.fontFace, catAxisLabelFontSize: text.fontSize,
    catAxisLineColor: c.colours.axis, catAxisLineSize: c.axisLinePt, catAxisMajorTickMark: "none" as const,
    // D101: the names stay in one column left of the plot, also when the axis line (the zero line) crosses the value axis at 0 inside it.
    catAxisLabelPos: "low" as const,
    catGridLine: { style: "none" as const },
    layout: { x: c.plot.x, y: 0, w: c.plot.w, h: 1 },
    ...(c.valueMin === undefined ? {} : { valAxisMinVal: c.valueMin }),
    ...(c.valueMax === undefined ? {} : { valAxisMaxVal: c.valueMax }),
    valAxisHidden: true, valGridLine: { style: "none" as const },
    valAxisLabelColor: text.color, valAxisLabelFontFace: text.fontFace, valAxisLabelFontSize: text.fontSize, valAxisLineColor: c.colours.axis,
    showLegend: false, showTitle: false,
    showValue: true, dataLabelPosition: "outEnd" as const, dataLabelFormatCode: c.series.values[0]?.format ?? "General",
    dataLabelColor: text.color, dataLabelFontFace: text.fontFace, dataLabelFontSize: text.fontSize, dataLabelFontBold: c.boldValues,
  };
}

/** The data of a native bar chart: one series, and the highlight bar's own fill. */
function barChartData(chart: BarChartSpec) {
  const values = chart.series.values;
  const pointStyles = chart.highlight === undefined ? {} : { pointStyles: values.map((_, i) => (i === chart.highlight ? { fill: chart.colours.highlight } : {})) };
  return { name: chart.series.name, labels: [...chart.categories], values: values.map((v) => v.value), ...pointStyles };
}

/** A placeholder in a card is a rounded rectangle; the card's fill and insets are on its layout placeholder. */
const cardShapeOptions = (card: Card | undefined) => (card === undefined ? {} : { shape: "roundRect" as const, rectRadius: card.radius });

const xmlAttribute = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * D82, D84: a value whose written form needs another number format than the
 * series' (a decimal among whole numbers, a grouped value among ungrouped
 * ones) gets a data label of its own with that format: a copy of the series
 * labels' settings. pptx-ts writes one format per series only.
 */
function withPointFormats(chartXml: string, formats: readonly string[], part: string): string {
  const labels = /<c:dLbls>(<c:numFmt formatCode="([^"]*)" sourceLinked="0"\/>)([\s\S]*?)<\/c:dLbls>/.exec(chartXml);
  if (labels === null) throw new FolioError(`${part}: expected the series data labels with one number format from pptx-ts, found none`);
  const [whole, numFmt = "", seriesFormat = "", rest = ""] = labels;
  // CT_DLbl has no leader lines and no extension list.
  const settings = rest.replace(/<c:showLeaderLines\b[^>]*\/>|<c:leaderLines>[\s\S]*?<\/c:leaderLines>|<c:extLst>[\s\S]*?<\/c:extLst>/g, "");
  const points = formats
    .map((format, i) => ({ format: xmlAttribute(format), i }))
    .filter(({ format }) => format !== seriesFormat)
    .map(({ format, i }) => `<c:dLbl><c:idx val="${i}"/><c:numFmt formatCode="${format}" sourceLinked="0"/>${settings}</c:dLbl>`);
  // #80: joined, not a replacement string, in which a "$&" of a unit would insert the matched XML.
  return chartXml.slice(0, labels.index) + `<c:dLbls>${points.join("")}${numFmt}${rest}</c:dLbls>` + chartXml.slice(labels.index + whole.length);
}

// Changes to the package after the write. pptx-ts has no option for any of them.
// D42: pptx-ts stores an embedded font as the bare font file; PowerPoint for
// Mac and LibreOffice read it as EOT (src/eot.ts).
const FONT_PART = /^ppt\/fonts\/[^/]+\.fntdata$/;
const SLIDE_OR_LAYOUT_PART = /^ppt\/(slides\/slide|slideLayouts\/slideLayout)\d+\.xml$/;
const CHART_PART = /^ppt\/charts\/chart(\d+)\.xml$/;
// D42: autofit off. pptx-ts leaves <a:bodyPr> empty for fit "none", so
// PowerPoint would take the autofit setting from the master.
const EMPTY_BODY_PR = /(<a:bodyPr\b[^>]*>)(<\/a:bodyPr>)/g;
// A body that the patch left without autofit off: a self-closing one, or one with other content.
const BODY_PR_WITHOUT_NO_AUTOFIT = /<a:bodyPr\b[^>]*(?:\/>|>(?!<a:noAutofit\/>))/g;

/** #80: every text body of a slide or layout part with autofit off; throws when pptx-ts wrote one that is not empty. */
function withNoAutofit(xml: string, part: string): string {
  const patched = xml.replace(EMPTY_BODY_PR, "$1<a:noAutofit/>$2");
  const missed = patched.match(BODY_PR_WITHOUT_NO_AUTOFIT)?.length ?? 0;
  if (missed > 0) throw new FolioError(`${part}: expected every <a:bodyPr> from pptx-ts to be empty, so autofit can be set off; ${missed} is not`);
  return patched;
}

/**
 * pptx-ts always writes a blank layout named DEFAULT (its own docs say it
 * cannot be removed). No slide uses it; it is removed so the master holds one
 * layout per slide layout in use (D41): the part, its relationships, its
 * content type and its entry in the master. #80: a miss fails the build.
 */
function removeDefaultLayout(pkg: Record<string, Uint8Array>): void {
  const text = (part: string) => strFromU8(pkg[part]!);
  const layout = Object.keys(pkg).find((part) => /^ppt\/slideLayouts\/slideLayout\d+\.xml$/.test(part) && text(part).includes('<p:cSld name="DEFAULT"'));
  if (layout === undefined) throw new FolioError("expected the blank layout DEFAULT from pptx-ts, found none");
  const file = layout.slice(layout.lastIndexOf("/") + 1);
  // The masters that list the layout, found before any part is removed: a master that still lists a removed layout is an invalid package.
  const masters = Object.keys(pkg)
    .filter((name) => /^ppt\/slideMasters\/slideMaster\d+\.xml$/.test(name))
    .flatMap((part) => {
      const relsPart = part.replace("slideMasters/", "slideMasters/_rels/") + ".rels";
      const rels = pkg[relsPart] === undefined ? "" : text(relsPart);
      const id = rels.match(new RegExp(`<Relationship Id="([^"]+)"[^>]*Target="\\.\\./slideLayouts/${file}"[^>]*/>`))?.[1];
      const entry = new RegExp(`<p:sldLayoutId [^>]*r:id="${id}"/>`);
      return id !== undefined && entry.test(text(part)) ? [{ part, relsPart, rels, id, entry }] : [];
    });
  if (masters.length === 0) throw new FolioError(`${layout}: expected a slide master that lists it from pptx-ts, found none`);
  delete pkg[layout];
  delete pkg[`ppt/slideLayouts/_rels/${file}.rels`];
  pkg["[Content_Types].xml"] = strToU8(text("[Content_Types].xml").replace(new RegExp(`<Override PartName="/ppt/slideLayouts/${file}"[^>]*/>`), ""));
  for (const { part, relsPart, rels, id, entry } of masters) {
    pkg[relsPart] = strToU8(rels.replace(new RegExp(`<Relationship Id="${id}"[^>]*/>`), ""));
    pkg[part] = strToU8(text(part).replace(entry, ""));
  }
}

/**
 * #45: the chart's own text style names the theme font. pptx-ts writes a
 * text style per axis and per label set only, and PowerPoint 16.115 draws the
 * category axis in Calibri without this one, even with the font installed.
 * With it, an installed font draws the axis; an embedded-only font still
 * gives Calibri there (spike/pptx/NOTE.md finding 33). D91: the owner accepts
 * Calibri axis names when the style font is only embedded; the value labels
 * and all slide text use the embedded font.
 */
function withChartTextStyle(chartXml: string, font: ThemeFont, part: string): string {
  const at = chartXml.indexOf("<c:externalData");
  if (at === -1) throw new FolioError(`${part}: expected <c:externalData> from pptx-ts to put the chart text style before, found none`);
  const ref = THEME_FONT_REF[font];
  const style = `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr><a:latin typeface="${ref}"/><a:ea typeface="${ref}"/><a:cs typeface="${ref}"/></a:defRPr></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>`;
  return chartXml.slice(0, at) + style + chartXml.slice(at);
}

const SLIDE_PART = /^ppt\/slides\/slide(\d+)\.xml$/;
// One shape of a slide part; a group's child shapes match one by one.
const SHAPE = /<p:sp>(?:(?!<p:sp>)[\s\S])*?<\/p:sp>/g;

/**
 * #63: pptx-ts puts every layout placeholder that a slide does not fill on
 * the slide, empty, after all of the slide's other shapes. A region that
 * native shapes fill (a diagram group, the tiles) then has an empty
 * placeholder over those shapes: PowerPoint shows "Click to add text" over
 * them and gives it the click meant for them. The slide drops that
 * placeholder; its layout keeps it (D41).
 */
function withoutPlaceholders(slideXml: string, names: readonly string[], part: string): string {
  const dropped: string[] = [];
  const xml = slideXml.replace(SHAPE, (sp) => {
    const name = sp.match(/<p:cNvPr id="\d+" name="([^"]*)"/)?.[1];
    if (name === undefined || !names.includes(name) || !/<p:ph\b/.test(sp)) return sp;
    dropped.push(name);
    return "";
  });
  if (dropped.length !== names.length) throw new FolioError(`${part}: expected the empty placeholders ${names.join(", ")} from pptx-ts, found ${dropped.join(", ") || "none"}`);
  return xml;
}

/**
 * charts: each chart, in the order the charts were added (pptx-ts numbers chart parts in that order).
 * filledRegions: per slide, in the order the slides were added, the placeholders it drops.
 */
export function patchPackage(bytes: Uint8Array, chartSpecs: readonly BarChartSpec[], filledRegions: readonly (readonly string[])[]): Uint8Array {
  const pkg = unzipSync(bytes);
  removeDefaultLayout(pkg);
  const charts = Object.keys(pkg).filter((part) => CHART_PART.test(part)).sort((a, b) => Number(CHART_PART.exec(a)![1]) - Number(CHART_PART.exec(b)![1]));
  if (charts.length !== chartSpecs.length) throw new FolioError(`the deck writer added ${chartSpecs.length} charts, but pptx-ts wrote ${charts.length} chart parts`);
  charts.forEach((part, i) => {
    const spec = chartSpecs[i]!;
    pkg[part] = strToU8(withChartTextStyle(withPointFormats(strFromU8(pkg[part]!), spec.series.values.map((v) => v.format), part), spec.font, part));
  });
  for (const part of Object.keys(pkg)) {
    const names = filledRegions[Number(SLIDE_PART.exec(part)?.[1]) - 1] ?? [];
    if (names.length > 0) pkg[part] = strToU8(withoutPlaceholders(strFromU8(pkg[part]!), names, part));
    if (SLIDE_OR_LAYOUT_PART.test(part)) pkg[part] = strToU8(withNoAutofit(strFromU8(pkg[part]!), part));
    if (FONT_PART.test(part)) pkg[part] = toEot(pkg[part]!);
  }
  return zipSync(pkg);
}

/**
 * A DeckWriter on pptx-ts 5.0.0. pptx-ts writes one shared slide master;
 * each defineSlideMaster() call adds one slide layout under it.
 */
export function createPptxTsWriter(): DeckWriter {
  const pptx = new PptxTs();
  let deckTheme: DeckTheme | undefined;
  // pptx-ts embeds a font asynchronously; toBytes waits for every one.
  const fonts: Promise<void>[] = [];
  // The letter spacing of each placeholder, by layout and placeholder name: every run of a slide carries it.
  const charSpacing = new Map<string, number>();
  // The placeholders whose runs are all bold (D123), by layout and placeholder name.
  const boldPlaceholders = new Set<string>();
  const chartSpecs: BarChartSpec[] = [];
  const filledRegions: (readonly string[])[] = [];
  // The card of each placeholder that has one, by layout and placeholder name: a slide's shape repeats its geometry, or it would be a plain rectangle.
  const cards = new Map<string, NonNullable<TextPlaceholder["card"]>>();
  return {
    setSlideSize(width, height) {
      pptx.defineLayout({ name: SLIDE_SIZE_NAME, width, height });
      pptx.layout = SLIDE_SIZE_NAME;
    },
    setTheme(theme: DeckTheme) {
      deckTheme = theme;
      const colorScheme = Object.fromEntries(Object.entries(theme.colours).map(([slot, colour]) => [slot, colour.replace(/^#/, "")]));
      pptx.theme = { headFontFace: theme.headingFont, bodyFontFace: theme.bodyFont, colorScheme };
    },
    defineLayout(layout: LayoutSpec) {
      for (const p of layout.placeholders) {
        charSpacing.set(`${layout.name}/${p.name}`, p.charSpacingPt);
        if (p.bold) boldPlaceholders.add(`${layout.name}/${p.name}`);
        if (p.card !== undefined) cards.set(`${layout.name}/${p.name}`, p.card);
      }
      pptx.defineSlideMaster({
        title: layout.name,
        background: { color: layout.background },
        objects: layout.placeholders.map((p) => ({ placeholder: { options: placeholderOptions(p) } })),
      });
    },
    addSlide(layout, text, charts = [], shapes = { before: [], after: [] }, notes = undefined) {
      // Resolve every colour first, so a rejected colour adds no slide.
      const runs = Object.entries(text).map(([name, paragraphs]) => [name, paragraphRuns(paragraphs, deckTheme, charSpacing.get(`${layout}/${name}`) ?? 0, boldPlaceholders.has(`${layout}/${name}`))] as const);
      filledRegions.push(shapes.filledRegions ?? []);
      const slide = pptx.addSlide({ masterTitle: layout });
      const addShape = (shape: TextShape) => {
        const { runs, options } = shapeText(shape);
        slide.addText(runs, options);
      };
      shapes.before.forEach(addShape);
      for (const [name, paragraphRuns] of runs) slide.addText(paragraphRuns, { placeholder: name, ...cardShapeOptions(cards.get(`${layout}/${name}`)) });
      shapes.after.forEach(addShape);
      for (const picture of shapes.pictures ?? []) {
        // D111: the box already has the picture's proportions, so the picture fills it uncropped.
        slide.addImage({ data: picture.src, ...picture.box, altText: picture.description, objectName: picture.name, shape: "roundRect", rectRadius: picture.radius });
      }
      for (const group of shapes.groups ?? []) {
        const { children, options } = groupOf(group);
        slide.addGroup(children, options);
      }
      for (const chart of charts) {
        slide.addChart([barChartData(chart)], barChartOptions(chart));
        chartSpecs.push(chart);
      }
      if (notes !== undefined) slide.addNotes(notes);
    },
    embedFont(font: EmbeddedFont) {
      fonts.push(pptx.embedFont({ data: font.data, typeface: font.family, style: font.slot }));
    },
    // pptx-ts writeFile() throws on Bun by design; toBytes() is the Bun path.
    async toBytes() {
      await Promise.all(fonts);
      return patchPackage(await pptx.toBytes(), chartSpecs, filledRegions);
    },
  };
}
