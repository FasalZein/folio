import PptxTs from "pptx-ts";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { ttfToEot } from "./eot";
import type { BarChartSpec, DataObjectSpec, DeckTheme, DeckWriter, LayoutSpec, PlaceholderSpec, TableSpec, ThemeFont } from "./writer";

// The theme font references in DrawingML: +mj-lt is the major (heading) font, +mn-lt the minor (body) font.
const THEME_FONT_REF: Record<ThemeFont, string> = { heading: "+mj-lt", body: "+mn-lt" };

function placeholderOptions(p: PlaceholderSpec) {
  const common = { name: p.name, idx: p.idx, ...p.box, margin: 0 };
  if (p.kind === "picture") {
    return { ...common, type: "pic" as const, shape: "roundRect" as const, rectRadius: p.radius };
  }
  return {
    ...common,
    type: p.kind,
    fontFace: THEME_FONT_REF[p.font],
    fontSize: p.sizePt,
    lineSpacing: p.lineSpacingPt,
    // pptx-ts writes no autofit element for "none"; noAutofit() below makes it explicit.
    fit: "none" as const,
    color: p.colour,
    valign: "top" as const,
    // The pptx-ts master text styles centre titles and bullet body text; a region is
    // left-aligned plain text in both renderers.
    align: "left" as const,
    bullet: false,
  };
}

// Line width of table borders, axis lines and gridlines, in points.
const RULE_PT = 1;

function addTable(slide: ReturnType<PptxTs["addSlide"]>, t: TableSpec) {
  const cell = (text: string, col: number, header: boolean) => ({
    text,
    options: {
      color: header ? t.headerText : t.text,
      fontFace: THEME_FONT_REF[header ? t.headerFont : t.font],
      fontSize: t.sizePt,
      align: t.align[col],
      valign: "middle" as const,
      ...(header ? { fill: { color: t.headerFill } } : {}),
    },
  });
  const rows = [t.header, ...t.rows].map((row, r) => row.map((text, c) => cell(text, c, r === 0)));
  slide.addTable(rows, {
    ...t.box,
    colW: t.header.map(() => t.box.w / t.header.length),
    rowH: rows.map(() => t.box.h / rows.length),
    border: { type: "solid", color: t.rule, width: RULE_PT },
  });
}

// Every text element of the chart gets a colour and a theme font reference. Without them pptx-ts
// writes its own defaults (black, Arial) into the chart part, also for the hidden data labels.
function addBarChart(slide: ReturnType<PptxTs["addSlide"]>, c: BarChartSpec) {
  const font = THEME_FONT_REF[c.font];
  const rule = { color: c.rule, width: RULE_PT };
  slide.addChart(
    c.series.map((s) => ({ name: s.name, labels: c.categories, values: s.values })),
    {
      type: "bar",
      barDir: "col",
      ...c.box,
      chartColors: c.series.map((s) => s.colour),
      catAxisLabelColor: c.text, catAxisLabelFontFace: font, catAxisLabelFontSize: c.sizePt,
      valAxisLabelColor: c.text, valAxisLabelFontFace: font, valAxisLabelFontSize: c.sizePt,
      dataLabelColor: c.text, dataLabelFontFace: font, dataLabelFontSize: c.sizePt,
      showLegend: true, legendPos: "b", legendColor: c.text, legendFontFace: font, legendFontSize: c.sizePt,
      catAxisLineColor: c.rule, valAxisLineColor: c.rule, valGridLine: rule,
    },
  );
}

function addObject(slide: ReturnType<PptxTs["addSlide"]>, o: DataObjectSpec) {
  if (o.kind === "table") addTable(slide, o);
  else addBarChart(slide, o);
}

// pptx-ts writes <a:prstGeom prst="rect"> on a picture that fills a picture placeholder,
// which hides the layout placeholder's rounded geometry. Patch: drop that geometry from the
// slide picture, so it inherits the layout's shape (and with it the style's radius).
const SLIDE_PART = /^ppt\/slides\/slide\d+\.xml$/;
const PLACEHOLDER_PIC_GEOMETRY = /(<p:pic>(?:(?!<\/p:pic>)[\s\S])*?<p:ph[^>]*\/>(?:(?!<\/p:pic>)[\s\S])*?)<a:prstGeom prst="rect"><a:avLst><\/a:avLst><\/a:prstGeom>/g;

// Patch: autofit off (D42). pptx-ts leaves <a:bodyPr> empty for fit "none", so PowerPoint would
// take the autofit setting from the master. Write <a:noAutofit/> into every empty text body
// of the layouts and slides.
const LAYOUT_PART = /^ppt\/slideLayouts\/slideLayout\d+\.xml$/;
const EMPTY_BODY_PR = /(<a:bodyPr\b[^>]*>)(<\/a:bodyPr>)/g;
// Patch: pptx-ts stores the raw TrueType file as the embedded font. LibreOffice reads embedded
// .pptx fonts as EOT and ignores a raw TrueType file, so wrap each one (finding 15).
const FONT_PART = /^ppt\/fonts\/font\d+\.fntdata$/;

function patchPackage(bytes: Uint8Array): Uint8Array {
  const pkg = unzipSync(bytes);
  for (const part of Object.keys(pkg)) {
    let xml: string | undefined;
    if (SLIDE_PART.test(part)) xml = strFromU8(pkg[part]!).replace(PLACEHOLDER_PIC_GEOMETRY, "$1");
    if (SLIDE_PART.test(part) || LAYOUT_PART.test(part)) xml = (xml ?? strFromU8(pkg[part]!)).replace(EMPTY_BODY_PR, "$1<a:noAutofit/>$2");
    if (xml !== undefined) pkg[part] = strToU8(xml);
    if (FONT_PART.test(part)) pkg[part] = ttfToEot(pkg[part]!);
  }
  return zipSync(pkg);
}

// pptx-ts 5.0.0 adapter. pptx-ts writes one shared slide master (slideMaster1.xml);
// each defineSlideMaster() call adds one slide layout under it.
export function createPptxTsWriter(): DeckWriter {
  const pptx = new PptxTs();
  return {
    setSlideSize(w, h) {
      pptx.defineLayout({ name: "STAGE", width: w, height: h });
      pptx.layout = "STAGE";
    },
    setTheme(theme: DeckTheme) {
      pptx.theme = {
        headFontFace: theme.headingFont,
        bodyFontFace: theme.bodyFont,
        colorScheme: { ...theme.colours },
      };
    },
    defineLayout(layout: LayoutSpec) {
      pptx.defineSlideMaster({
        title: layout.name,
        background: { color: layout.background },
        objects: layout.placeholders.map((p) => ({ placeholder: { options: placeholderOptions(p) } })),
      });
    },
    addSlide(layout, text, images = {}, objects = []) {
      const slide = pptx.addSlide({ masterTitle: layout });
      for (const [name, value] of Object.entries(text)) {
        slide.addText(value, { placeholder: name });
      }
      for (const [name, png] of Object.entries(images)) {
        slide.addImage({ placeholder: name, data: `image/png;base64,${Buffer.from(png).toString("base64")}` });
      }
      for (const o of objects) addObject(slide, o);
    },
    // pptx-ts stores the whole font file as ppt/fonts/fontN.fntdata and lists it in p:embeddedFontLst.
    embedFont: (family, fontFile) => pptx.embedFont({ data: fontFile, typeface: family }),
    // writeFile() throws runtime/file-output-unavailable on Bun by design; toBytes() is the Bun path.
    toBytes: async () => patchPackage(await pptx.toBytes()),
  };
}
