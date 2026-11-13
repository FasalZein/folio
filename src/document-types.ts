import type { FurnitureSet } from "./furniture";

// D5: the document types of the first release. A front matter `type` value
// writes each name with hyphens: "case study" is case-study.
export const DOCUMENT_TYPE_NAMES = ["report", "summary", "deck", "one-pager", "case-study", "technical-spec"] as const;

export type DocumentTypeName = (typeof DOCUMENT_TYPE_NAMES)[number];

/**
 * D22: flow pages run on and Chrome breaks them under break rules; fixed pages
 * are composed one by one.
 */
export type PageModel = "flow" | "fixed";

/**
 * A page size: its name and its width and height in millimetres. The CSS
 * @page rule and the page size build check both read it.
 */
export type PageSize = { name: string; widthMm: number; heightMm: number };

/**
 * What a document type sets: its page model, its page size (D6) and its
 * default page furniture with each piece's variant (D23).
 */
export type DocumentType = { name: DocumentTypeName; pageModel: PageModel; pageSize: PageSize; furniture: FurnitureSet };

/**
 * The document types folio can build. This is the one place where a type sets
 * its page model and page furniture. The other D5 types are added by later
 * tickets.
 */
// ISO 216 A4, portrait.
const A4_PORTRAIT: PageSize = { name: "A4 portrait", widthMm: 210, heightMm: 297 };
// D6, D13: 16:9 at the size PowerPoint gives the 1920 by 1080 slide grid,
// 13.333 by 7.5 inches. Chrome writes it as 1280 by 720 CSS pixels.
const MM_PER_INCH = 25.4;
const WIDESCREEN: PageSize = { name: "16:9 (13.333 x 7.5 in)", widthMm: (40 / 3) * MM_PER_INCH, heightMm: 7.5 * MM_PER_INCH };

const BUILT_TYPES: { readonly [N in DocumentTypeName]?: DocumentType } = {
  report: {
    name: "report",
    pageModel: "flow",
    pageSize: A4_PORTRAIT,
    furniture: { "running-header": "plain", "running-footer": "plain", "confidentiality-mark": "plain", "page-number": "plain" },
  },
  // One fixed A4 page (D22). A page number on a single page says nothing.
  "one-pager": {
    name: "one-pager",
    pageModel: "fixed",
    pageSize: A4_PORTRAIT,
    furniture: { "running-footer": "plain", "confidentiality-mark": "plain" },
  },
  // D19, D22: one fixed 16:9 page per slide (src/deck.ts). No page furniture yet (#16).
  deck: {
    name: "deck",
    pageModel: "fixed",
    pageSize: WIDESCREEN,
    furniture: {},
  },
};

export function isDocumentTypeName(name: string): name is DocumentTypeName {
  return (DOCUMENT_TYPE_NAMES as readonly string[]).includes(name);
}

/** The document type with this name, or undefined when it is not built yet. */
export function builtDocumentType(name: DocumentTypeName): DocumentType | undefined {
  return BUILT_TYPES[name];
}

/** The names of the document types that folio can build. */
export function builtTypeNames(): DocumentTypeName[] {
  return DOCUMENT_TYPE_NAMES.filter((name) => BUILT_TYPES[name] !== undefined);
}
