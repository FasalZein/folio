import { strFromU8, unzipSync } from "fflate";
import { getDocumentProxy, getResolvedPDFJS } from "unpdf";
import type { DocumentType } from "./document-types";
import { contrastProblems, type ShownColours } from "./contrast";
import { FolioError } from "./errors";
import type { BoxMisfit, Overflow, PageLayout } from "./fixed-pages";
import { embeddingForbidden } from "./font-file";
import type { Style } from "./style";
import { holdsCharacter, type TextBoxLines } from "./text-fit";

/** What the PowerPoint checks (T4) read: the file, and the line count of each text box predicted from its font file. */
export type PowerPointOutput = { bytes: Uint8Array; lineCounts: readonly TextBoxLines[] };

// T3: build checks run on every build, on the printed PDF, before any output
// is written. This module holds the page size and fonts embedded checks. A
// later check that reads the PDF and the page layout (overflow, placeholder
// values, greyscale, page count) is one more entry in BUILD_CHECKS. The
// overflow and page count checks read the fixed pages that
// src/fixed-pages.ts measured. The contrast check (src/contrast.ts) reads the
// colours of the printed page instead, so checkPdf runs it on its own.

/** One font that a PDF page uses, as pdf.js reads it. */
type PdfFont = { name: string; embedded: boolean };

/** What the build checks read from a printed PDF. */
export type PrintedPdf = { pages: { width: number; height: number; text: string }[]; fonts: PdfFont[] };

/** The source a build printed: its path as the command was given it, and its text. */
export type SourceText = { file: string; text: string };

/** A build check reads the printed PDF, for fixed pages the measured page layout, and the source to locate a problem. */
type BuildCheck = { name: string; run(pdf: PrintedPdf, type: DocumentType, style: Style, layout: PageLayout, source: SourceText): string[] };

/** Fails a build. Its message holds one line per problem, each naming the failed build check. */
export class BuildCheckError extends FolioError {
  constructor(problems: readonly { check: string; problem: string }[]) {
    super(problems.map((p) => `build check "${p.check}" failed: ${p.problem}`).join("\n"));
  }
}

const PT_PER_MM = 72 / 25.4;
// Chrome rounds the page box to whole CSS pixels: it writes A4 (595.28 x
// 841.89 pt) as 594.96 x 841.92 pt.
const PAGE_SIZE_TOLERANCE_PT = 1;

const pt = (n: number) => n.toFixed(2);

const pageSize: BuildCheck = {
  name: "page size",
  run(pdf, type) {
    const { widthMm, heightMm, name } = type.pageSize;
    const width = widthMm * PT_PER_MM;
    const height = heightMm * PT_PER_MM;
    const problems: string[] = [];
    pdf.pages.forEach((page, i) => {
      if (Math.abs(page.width - width) > PAGE_SIZE_TOLERANCE_PT || Math.abs(page.height - height) > PAGE_SIZE_TOLERANCE_PT) {
        problems.push(`page ${i + 1} is ${pt(page.width)} x ${pt(page.height)} pt, expected ${name} (${pt(width)} x ${pt(height)} pt) for document type ${type.name}`);
      }
    });
    return problems;
  },
};

// Chrome names a font in the PDF after its PostScript name, with a subset
// prefix ("AAAAAA+"), and adds "_<instance>" for an instance of a variable
// font ("HankenGrotesk-Regular_wght28A0000").
const SUBSET_PREFIX = /^[A-Z]{6}\+/;

const fontsEmbedded: BuildCheck = {
  name: "fonts embedded",
  run(pdf, _type, style, _layout, source) {
    const files = style.fonts;
    const problems: string[] = [];
    const hostFonts: string[] = [];
    for (const font of pdf.fonts) {
      const name = font.name.replace(SUBSET_PREFIX, "");
      if (!font.embedded) problems.push(`font "${name}" is not embedded in the PDF`);
      const file = files.find((f) => f.postScriptName !== undefined && (name === f.postScriptName || name.startsWith(`${f.postScriptName}_`)));
      if (file === undefined) {
        hostFonts.push(name);
        continue;
      }
      const forbidden = embeddingForbidden(file.fsType);
      if (forbidden !== undefined) {
        problems.push(`font "${name}" from ${file.path} may not be embedded: its embedding flag (OS/2 fsType 0x${file.fsType.toString(16).padStart(4, "0")}) says ${forbidden}`);
      }
    }
    if (hostFonts.length === 0) return problems;
    // Chrome falls back to a host font for a character that no font of the
    // style has. D127: the problem names each source line and character; a
    // character folio adds itself (none in the source) keeps the font's name.
    const unheld = unheldCharacters(source, style);
    const hostFont = (name: string) => `font "${name}" is not from a font file of style "${style.name}" (Chrome uses a host font for characters the style's fonts do not have)`;
    return [...problems, ...(unheld.length > 0 ? unheld : hostFonts.map(hostFont))];
  },
};

// Characters no font needs to draw: spaces, control characters and the
// default-ignorable marks (soft hyphen, zero-width marks, word joiner,
// variation selectors, byte order mark).
const NOT_DRAWN = /[\p{White_Space}\p{Cc}\u00AD\u200B-\u200F\u2060\uFE00-\uFE0F\uFEFF]/u;

/** U+2705 for ✅: the code point in four or more hex digits. */
const codePoint = (character: string) => "U+" + character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0");

/**
 * D127: one problem for each source line and each character on it that no
 * font file of the style holds, located as `<source>:<line>:`.
 */
function unheldCharacters(source: SourceText, style: Style): string[] {
  const held = new Map<string, boolean>();
  const isHeld = (character: string): boolean => {
    const known = held.get(character);
    if (known !== undefined) return known;
    const found = style.fonts.some((file) => holdsCharacter(file, character));
    held.set(character, found);
    return found;
  };
  const hostFontNote = `is in no font file of style "${style.name}", so Chrome draws it with a host font; remove it or use a style whose fonts hold it`;
  return source.text.split("\n").flatMap((line, index) =>
    [...new Set(line)].filter((character) => !NOT_DRAWN.test(character) && !isHeld(character)).map((character) => `${source.file}:${index + 1}: the character "${character}" (${codePoint(character)}) ${hostFontNote}`),
  );
}

const EDGE_WORDS: Record<Overflow["edge"], string> = {
  top: "passes the top margin",
  right: "passes the right margin",
  bottom: "passes the bottom margin",
  left: "passes the left margin",
  clipped: "is clipped",
};

const mm = (n: number) => n.toFixed(1);

// T3, D22: no content of a fixed page passes the page margins or is clipped,
// and no text in a component or table cell of any document is wider than its
// box (#60; src/fixed-pages.ts measureBoxFit). The text keeps its role size.
const overflow: BuildCheck = {
  name: "overflow",
  run(_pdf, _type, _style, layout) {
    const wide = (layout.boxFit ?? []).map((b) => `${b.file}:${b.line ?? "?"}: ${b.where}: text "${b.text}" runs ${mm(b.byMm)} mm past ${b.edge === "padding" ? "the padding of its box (its tile, card or cell)" : `the ${b.edge}`}${fitAdvice(b)}`);
    // Tiles of one row share their source line: the same text in each prints one problem.
    return [...new Set(wide), ...pageOverflows(layout)];
  },
};

/** D106: a table past the margin is wider than its column; other text is wider than its box. */
function fitAdvice(misfit: BoxMisfit): string {
  if (misfit.otherCells === undefined) return "; give it a shorter text or the box more room";
  const others = misfit.otherCells === 0 ? "" : ` (and ${misfit.otherCells} more cells)`;
  return `${others}: the table is wider than its column; give it fewer columns or shorter cell texts`;
}

/** The first overflow of each fixed page, past its margins or clipped. */
function pageOverflows(layout: PageLayout): string[] {
  // In a flow document only the cover pages are fixed (#31).
  const unit = layout.model === "flow" ? "cover page" : layout.unit;
  const atLine = (line: number | undefined) => (line === undefined ? "" : ` at line ${line}`);
  return layout.pages.flatMap(({ line, overflow: o }, i) => {
    if (o === undefined) return [];
    const inside = [o.inComponent && `component "${o.inComponent.name}"${atLine(o.inComponent.line)}`, o.inRegion && `region "${o.inRegion.name}"${atLine(o.inRegion.line)}`].filter(Boolean);
    const within = inside.length === 0 ? "" : ` (inside ${inside.join(", ")})`;
    // A slide has no page margins: its content passes the slide's edge.
    const edge = unit === "slide" ? EDGE_WORDS[o.edge].replace("margin", "edge of the slide") : EDGE_WORDS[o.edge];
    return [`${unit} ${i + 1}${atLine(line)}: ${o.what}${atLine(o.line)}${within} ${edge} by ${mm(o.byMm)} mm`];
  });
}

// T3: a fixed-page document prints one PDF page per fixed page (one for a one-pager).
const pageCount: BuildCheck = {
  name: "page count",
  run(pdf, type, _style, layout) {
    if (layout.model === "flow") return [];
    const expected = layout.pages.length;
    if (pdf.pages.length === expected) return [];
    return [`the PDF has ${pdf.pages.length} pages, expected exactly ${expected} for document type ${type.name} (fixed pages)`];
  },
};

const px = (n: number) => n.toFixed(1);

// T3, D66: no diagram text is smaller than the style's smallest type role.
const diagramText: BuildCheck = {
  name: "diagram text",
  run(_pdf, _type, _style, layout) {
    return (layout.diagramText ?? []).map(
      (s) =>
        `${s.file}:${s.line ?? "?"}: component "${s.component}": text "${s.text}" is ${px(s.sizePx)} px, smaller than the smallest type role "${s.smallestRole}" (${px(s.smallestPx)} px); give the diagram fewer rows or more room`,
    );
  },
};

// T3, D22, D66: no diagram text runs past its diagram or past its grid cells (src/fixed-pages.ts measureDiagramFit).
const diagramFit: BuildCheck = {
  name: "diagram fit",
  run(_pdf, _type, _style, layout) {
    return (layout.diagramFit ?? []).map((m) => `${m.file}:${m.line ?? "?"}: component "${m.component}": text "${m.text}" ${m.reason}`);
  },
};

// D129: no flow diagram on a page is taller than the page content height with its text at the smallest type role: it would be split over pages.
const diagramHeight: BuildCheck = {
  name: "diagram height",
  run(_pdf, _type, _style, layout) {
    return (layout.diagramHeight ?? []).map(
      (t) =>
        `${t.file}:${t.line ?? "?"}: component "${t.component}": the diagram needs ${mm(t.neededMm)} mm of height with its text at the smallest type role "${t.smallestRole}", and the page has room for ${mm(t.availableMm)} mm; cut nodes or lines so that it fits on one page`,
    );
  },
};

const BUILD_CHECKS: readonly BuildCheck[] = [pageSize, fontsEmbedded, overflow, pageCount, diagramText, diagramFit, diagramHeight];

const SLIDE_PART = /^ppt\/slides\/slide(\d+)\.xml$/;
const XML_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
/**
 * The text with no whitespace and no character that prints nothing (a soft
 * hyphen, a zero-width space): the PDF splits words and lines in its own
 * places (one text item per letter for tracked text) and drops those characters.
 */
const withoutSpaces = (text: string) => text.replace(/[\s\p{Default_Ignorable_Code_Point}]+/gu, "");

const unescapeXml = (text: string) => text.replace(/&(\w+);/g, (entity, name: string) => XML_ENTITIES[name] ?? entity);
const CHART_PART = /^ppt\/charts\/chart\d+\.xml$/;
const SLIDE_RELS_PART = /^ppt\/slides\/_rels\/slide\d+\.xml\.rels$/;

/**
 * A number as an Excel number format shows it, for the formats the deck
 * writer writes (src/deck-pptx.ts valueFormat): digit placeholders with an
 * optional group separator and decimals, and quoted or escaped literals. Any
 * other character is shown as it is; "General" shows the number as written in the cache.
 */
function formatNumber(cached: string, format: string): string {
  if (format === "General") return cached;
  const value = Number(cached);
  return [...format.matchAll(/"([^"]*)"|\\(.)|([#0,]+(?:\.0+)?)|(.)/g)]
    .map(([, quoted, escaped, digits, other]) => {
      if (digits === undefined) return quoted ?? escaped ?? other ?? "";
      const [whole = "", decimals = ""] = digits.split(".");
      const fixed = Math.abs(value).toFixed(decimals.length);
      const [integer = "", fraction] = fixed.split(".");
      const padded = integer.padStart((whole.match(/0/g) ?? []).length, "0");
      const grouped = whole.includes(",") ? padded.replace(/\B(?=(\d{3})+$)/g, ",") : padded;
      return (value < 0 ? "-" : "") + grouped + (fraction === undefined ? "" : `.${fraction}`);
    })
    .join("");
}

/**
 * The text a native chart part shows: per series, the category names, then
 * each value as its data label shows it (a point's own label format, else
 * the series' format). The order of the HTML chart's text (src/chart.ts barChartTexts).
 */
function chartText(xml: string): string[] {
  return [...xml.matchAll(/<c:ser>([\s\S]*?)<\/c:ser>/g)].flatMap(([, ser]) => {
    const points = (block: string | undefined) => [...(block ?? "").matchAll(/<c:pt idx="(\d+)">\s*<c:v>([^<]*)<\/c:v>/g)].map(([, idx, v]) => ({ idx: idx!, v: unescapeXml(v!) }));
    const labels = ser!.match(/<c:dLbls>([\s\S]*?)<\/c:dLbls>/)?.[1] ?? "";
    const pointFormats = new Map([...labels.matchAll(/<c:dLbl><c:idx val="(\d+)"\/><c:numFmt formatCode="([^"]*)"/g)].map(([, idx, code]) => [idx!, unescapeXml(code!)]));
    const seriesFormat = unescapeXml(labels.replace(/<c:dLbl>[\s\S]*?<\/c:dLbl>/g, "").match(/<c:numFmt formatCode="([^"]*)"/)?.[1] ?? "General");
    const showsValues = /<c:showVal val="1"\/>/.test(labels);
    return [
      ...points(ser!.match(/<c:cat>[\s\S]*?<\/c:cat>/)?.[0]).map((p) => p.v),
      ...(showsValues ? points(ser!.match(/<c:val>[\s\S]*?<\/c:val>/)?.[0]).map((p) => formatNumber(p.v, pointFormats.get(p.idx) ?? seriesFormat)) : []),
    ];
  });
}

/**
 * The text of each slide of a PowerPoint package, in slide order: the text of
 * every run, then the text of each native chart on the slide (#45). Speaker
 * notes are separate parts and are left out.
 */
function slideTexts(pptx: Uint8Array): string[] {
  const parts = unzipSync(pptx, { filter: (file) => SLIDE_PART.test(file.name) || SLIDE_RELS_PART.test(file.name) || CHART_PART.test(file.name) });
  const charts = (slidePart: string, xml: string) => {
    const rels = parts[slidePart.replace("slides/", "slides/_rels/") + ".rels"];
    if (rels === undefined) return [];
    const targets = new Map([...strFromU8(rels).matchAll(/<Relationship\b[^>]*>/g)].map(([rel]) => [rel.match(/Id="([^"]+)"/)?.[1], rel.match(/Target="([^"]+)"/)?.[1]]));
    return [...xml.matchAll(/<c:chart\b[^>]*r:id="([^"]+)"/g)].flatMap(([, id]) => {
      const target = targets.get(id)?.replace(/^\.\.\//, "ppt/").replace(/^\//, "");
      const chart = target === undefined ? undefined : parts[target];
      return chart === undefined ? [] : chartText(strFromU8(chart));
    });
  };
  return Object.keys(parts)
    .filter((part) => SLIDE_PART.test(part))
    .sort((a, b) => Number(SLIDE_PART.exec(a)![1]) - Number(SLIDE_PART.exec(b)![1]))
    .map((part) => {
      const xml = strFromU8(parts[part]!);
      return [...[...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(([, t]) => unescapeXml(t!)), ...charts(part, xml)].join(" ");
    });
}

const quoted = (text: string) => (text === "" ? "nothing" : `"${text}"`);

/**
 * T4: the text of each slide in the PowerPoint file equals the text of its
 * page in the PDF. Both renderers write a slide's regions in source order, so
 * the two texts are compared character by character with whitespace left out;
 * a problem names the part that differs. Limits of this first version: a lost
 * space between two words, and words moved from one region to another on the
 * same slide, are not found.
 */
function textParity(pdfPages: readonly string[], pptxSlides: readonly string[]): string[] {
  if (pdfPages.length !== pptxSlides.length) return [`the PowerPoint file has ${pptxSlides.length} slides and the PDF ${pdfPages.length} pages`];
  return pptxSlides.flatMap((slide, i) => {
    const pdf = withoutSpaces(pdfPages[i]!);
    const pptx = withoutSpaces(slide);
    if (pdf === pptx) return [];
    let head = 0;
    while (head < pdf.length && pdf[head] === pptx[head]) head++;
    let tail = 0;
    while (tail < pdf.length - head && tail < pptx.length - head && pdf[pdf.length - 1 - tail] === pptx[pptx.length - 1 - tail]) tail++;
    return [`slide ${i + 1}: the PowerPoint text differs from the PDF text (whitespace left out): the PDF has ${quoted(pdf.slice(head, pdf.length - tail))} where the PowerPoint file has ${quoted(pptx.slice(head, pptx.length - tail))}`];
  });
}

/** T4: the text parity problems of a PowerPoint file against the PDF of the same deck, one per slide that differs. */
export async function checkTextParity(pdfBytes: Uint8Array, pptxBytes: Uint8Array): Promise<string[]> {
  const pdf = await readPdf(pdfBytes);
  return textParity(pdf.pages.map((page) => page.text), slideTexts(pptxBytes));
}

const plural = (n: number) => `${n} line${n === 1 ? "" : "s"}`;

/**
 * D42, T4: the line count of each text box predicted from its font file
 * equals the line count of its region in the Chrome render.
 */
export function checkLineCounts(predicted: readonly TextBoxLines[], layout: PageLayout): string[] {
  if (layout.model === "flow") return [];
  return predicted.flatMap(({ slide, region, lines }) => {
    const chrome = layout.pages[slide - 1]?.regionLines?.[region];
    if (chrome === lines) return [];
    return [`slide ${slide}: region "${region}" has ${chrome === undefined ? "no measured lines" : plural(chrome)} in the Chrome render, but the font file predicts ${plural(lines)} in PowerPoint`];
  });
}


/** Reads the page sizes and the fonts of every page of a PDF. */
async function readPdf(pdfBytes: Uint8Array): Promise<PrintedPdf> {
  const { OPS } = await getResolvedPDFJS();
  // fontExtraProperties keeps each font's name in pdf.js.
  const pdf = await getDocumentProxy(pdfBytes, { fontExtraProperties: true });
  try {
    const pages: PrintedPdf["pages"] = [];
    const fonts = new Map<string, PdfFont>();
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = page.view;
      // A text item ends a line or holds its own spaces; a line end is a space between words.
      const content = await page.getTextContent();
      const text = content.items.map((item) => ("str" in item ? item.str + (item.hasEOL ? " " : "") : "")).join("");
      pages.push({ width: x1 - x0, height: y1 - y0, text });
      const ops = await page.getOperatorList();
      ops.fnArray.forEach((fn, i) => {
        if (fn !== OPS.setFont) return;
        const id = String(ops.argsArray[i]?.[0]);
        // pdf.js loads every font that an operator list sets into commonObjs.
        const font = page.commonObjs.get(id) as { name?: string; missingFile?: boolean; isType3Font?: boolean };
        const name = font.name ?? id;
        // A Type3 font carries its glyph programs in the PDF; any other font is embedded when pdf.js found its font file.
        fonts.set(name, { name, embedded: font.isType3Font === true || font.missingFile === false });
      });
    }
    return { pages, fonts: [...fonts.values()] };
  } finally {
    await pdf.loadingTask.destroy();
  }
}

/**
 * Runs every build check on a printed PDF, its measured page layout and the
 * colour pairs its page shows (contrast, src/contrast.ts), and for a deck the PowerPoint checks on its PowerPoint file (T4); throws one
 * BuildCheckError that lists every failed check.
 */
export async function checkPdf(pdfBytes: Uint8Array, type: DocumentType, style: Style, layout: PageLayout, shown: readonly ShownColours[], source: SourceText, pptx?: PowerPointOutput): Promise<void> {
  if ((layout.model === "fixed") !== (type.pageModel === "fixed")) throw new Error(`document type ${type.name} has the ${type.pageModel} page model, but the layout is ${layout.model}`);
  const pdf = await readPdf(pdfBytes);
  const problems = BUILD_CHECKS.flatMap((check) => check.run(pdf, type, style, layout, source).map((problem) => ({ check: check.name, problem })));
  problems.push(...contrastProblems(shown, style).map((problem) => ({ check: "contrast", problem })));
  if (pptx !== undefined) {
    problems.push(...textParity(pdf.pages.map((page) => page.text), slideTexts(pptx.bytes)).map((problem) => ({ check: "text parity", problem })));
    problems.push(...checkLineCounts(pptx.lineCounts, layout).map((problem) => ({ check: "text fit", problem })));
  }
  if (problems.length > 0) throw new BuildCheckError(problems);
}
