import { strFromU8, unzipSync } from "fflate";
import { getDocumentProxy, getResolvedPDFJS } from "unpdf";
import type { DocumentType } from "./document-types";
import { FolioError } from "./errors";
import type { Overflow, PageLayout } from "./fixed-pages";
import { embeddingForbidden } from "./font-file";
import type { Style } from "./style";

// T3: build checks run on every build, on the printed PDF, before any output
// is written. This module holds the page size and fonts embedded checks. A
// later check (overflow, placeholder values, contrast, greyscale, page count)
// is one more entry in BUILD_CHECKS. The overflow and page count checks read
// the fixed pages that src/fixed-pages.ts measured.

/** One font that a PDF page uses, as pdf.js reads it. */
type PdfFont = { name: string; embedded: boolean };

/** What the build checks read from a printed PDF. */
export type PrintedPdf = { pages: { width: number; height: number; text: string }[]; fonts: PdfFont[] };

/** A build check reads the printed PDF and, for fixed pages, the measured page layout. */
type BuildCheck = { name: string; run(pdf: PrintedPdf, type: DocumentType, style: Style, layout: PageLayout): string[] };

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
  run(pdf, _type, style) {
    const files = style.fonts;
    const problems: string[] = [];
    for (const font of pdf.fonts) {
      const name = font.name.replace(SUBSET_PREFIX, "");
      if (!font.embedded) problems.push(`font "${name}" is not embedded in the PDF`);
      const file = files.find((f) => f.postScriptName !== undefined && (name === f.postScriptName || name.startsWith(`${f.postScriptName}_`)));
      if (file === undefined) {
        // Chrome falls back to a host font for a character that no font of the style has.
        problems.push(`font "${name}" is not from a font file of style "${style.name}" (Chrome uses a host font for characters the style's fonts do not have)`);
        continue;
      }
      const forbidden = embeddingForbidden(file.fsType);
      if (forbidden !== undefined) {
        problems.push(`font "${name}" from ${file.path} may not be embedded: its embedding flag (OS/2 fsType 0x${file.fsType.toString(16).padStart(4, "0")}) says ${forbidden}`);
      }
    }
    return problems;
  },
};

const EDGE_WORDS: Record<Overflow["edge"], string> = {
  top: "passes the top margin",
  right: "passes the right margin",
  bottom: "passes the bottom margin",
  left: "passes the left margin",
  clipped: "is clipped",
};

const mm = (n: number) => n.toFixed(1);

// T3, D22: no content of a fixed page passes the page margins or is clipped.
const overflow: BuildCheck = {
  name: "overflow",
  run(_pdf, _type, _style, layout) {
    if (layout.model === "flow") return [];
    const atLine = (line: number | undefined) => (line === undefined ? "" : ` at line ${line}`);
    return layout.pages.flatMap(({ line, overflow: o }, i) => {
      if (o === undefined) return [];
      const inside = [o.inComponent && `component "${o.inComponent.name}"${atLine(o.inComponent.line)}`, o.inRegion && `region "${o.inRegion.name}"${atLine(o.inRegion.line)}`].filter(Boolean);
      const within = inside.length === 0 ? "" : ` (inside ${inside.join(", ")})`;
      // A slide has no page margins: its content passes the slide's edge.
      const edge = layout.unit === "slide" ? EDGE_WORDS[o.edge].replace("margin", "edge of the slide") : EDGE_WORDS[o.edge];
      return [`${layout.unit} ${i + 1}${atLine(line)}: ${o.what}${atLine(o.line)}${within} ${edge} by ${mm(o.byMm)} mm`];
    });
  },
};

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

const BUILD_CHECKS: readonly BuildCheck[] = [pageSize, fontsEmbedded, overflow, pageCount];

const SLIDE_PART = /^ppt\/slides\/slide(\d+)\.xml$/;
const XML_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const words = (text: string) => text.split(/\s+/).filter((word) => word !== "");

/** The text of each slide of a PowerPoint package, in slide order: the text of every run. Speaker notes are separate parts and are left out. */
function slideTexts(pptx: Uint8Array): string[] {
  const parts = unzipSync(pptx, { filter: (file) => SLIDE_PART.test(file.name) });
  return Object.keys(parts)
    .sort((a, b) => Number(SLIDE_PART.exec(a)![1]) - Number(SLIDE_PART.exec(b)![1]))
    .map((part) => [...strFromU8(parts[part]!).matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(([, t]) => t!.replace(/&(\w+);/g, (entity, name: string) => XML_ENTITIES[name] ?? entity)).join(" "));
}

/** The words of a that b does not have, counted: a word twice in a and once in b is listed once. */
function missingWords(a: readonly string[], b: readonly string[]): string[] {
  const left = new Map<string, number>();
  for (const word of b) left.set(word, (left.get(word) ?? 0) + 1);
  return a.filter((word) => {
    const n = left.get(word) ?? 0;
    left.set(word, n - 1);
    return n <= 0;
  });
}

const quoted = (list: readonly string[]) => (list.length === 0 ? "nothing" : list.map((word) => `"${word}"`).join(", "));

/**
 * T4: the text of each slide in the PowerPoint file equals the text of its
 * page in the PDF. The two renderers order the regions of a slide in their
 * own way and break lines in their own places, so a slide's words are compared
 * as a set, counted: a changed, missing or extra word is found, a change of
 * word order inside a slide is not.
 */
function textParity(pdfPages: readonly string[], pptxSlides: readonly string[]): string[] {
  if (pdfPages.length !== pptxSlides.length) return [`the PowerPoint file has ${pptxSlides.length} slides and the PDF ${pdfPages.length} pages`];
  return pptxSlides.flatMap((slide, i) => {
    const pdfWords = words(pdfPages[i]!);
    const pptxWords = words(slide);
    const onlyPdf = missingWords(pdfWords, pptxWords);
    const onlyPptx = missingWords(pptxWords, pdfWords);
    if (onlyPdf.length === 0 && onlyPptx.length === 0) return [];
    return [`slide ${i + 1}: the PowerPoint text differs from the PDF text: the PDF has ${quoted(onlyPdf)} and the PowerPoint file has ${quoted(onlyPptx)} instead`];
  });
}

/** T4: the text parity problems of a PowerPoint file against the PDF of the same deck, one per slide that differs. */
export async function checkTextParity(pdfBytes: Uint8Array, pptxBytes: Uint8Array): Promise<string[]> {
  const pdf = await readPdf(pdfBytes);
  return textParity(pdf.pages.map((page) => page.text), slideTexts(pptxBytes));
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
 * Runs every build check on a printed PDF and its measured page layout, and
 * for a deck the PowerPoint checks on its PowerPoint file (T4); throws one
 * BuildCheckError that lists every failed check.
 */
export async function checkPdf(pdfBytes: Uint8Array, type: DocumentType, style: Style, layout: PageLayout, pptx?: Uint8Array): Promise<void> {
  if ((layout.model === "fixed") !== (type.pageModel === "fixed")) throw new Error(`document type ${type.name} has the ${type.pageModel} page model, but the layout is ${layout.model}`);
  const pdf = await readPdf(pdfBytes);
  const problems = BUILD_CHECKS.flatMap((check) => check.run(pdf, type, style, layout).map((problem) => ({ check: check.name, problem })));
  if (pptx !== undefined) {
    problems.push(...textParity(pdf.pages.map((page) => page.text), slideTexts(pptx)).map((problem) => ({ check: "text parity", problem })));
  }
  if (problems.length > 0) throw new BuildCheckError(problems);
}
