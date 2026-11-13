import { getDocumentProxy, getResolvedPDFJS } from "unpdf";
import type { DocumentType } from "./document-types";
import { FolioError } from "./errors";
import type { Overflow, PageLayout } from "./fixed-pages";
import { embeddingForbidden, readFontFile } from "./font-file";
import type { Style } from "./style";

// T3: build checks run on every build, on the printed PDF, before any output
// is written. This module holds the page size and fonts embedded checks. A
// later check (overflow, placeholder values, contrast, greyscale, page count)
// is one more entry in BUILD_CHECKS. The overflow and page count checks read
// the fixed pages that src/fixed-pages.ts measured.

/** One font that a PDF page uses, as pdf.js reads it. */
type PdfFont = { name: string; embedded: boolean };

/** What the build checks read from a printed PDF. */
export type PrintedPdf = { pages: { width: number; height: number }[]; fonts: PdfFont[] };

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
    const files = style.fonts.map((font) => ({ path: font.path, ...readFontFile(font.path) }));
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
      pages.push({ width: x1 - x0, height: y1 - y0 });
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
 * Runs every build check on a printed PDF and its measured page layout;
 * throws one BuildCheckError that lists every failed check.
 */
export async function checkPdf(pdfBytes: Uint8Array, type: DocumentType, style: Style, layout: PageLayout): Promise<void> {
  if ((layout.model === "fixed") !== (type.pageModel === "fixed")) throw new Error(`document type ${type.name} has the ${type.pageModel} page model, but the layout is ${layout.model}`);
  const pdf = await readPdf(pdfBytes);
  const problems = BUILD_CHECKS.flatMap((check) => check.run(pdf, type, style, layout).map((problem) => ({ check: check.name, problem })));
  if (problems.length > 0) throw new BuildCheckError(problems);
}
