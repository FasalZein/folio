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
 * What a document type sets: its page model, its page size (D6) and its
 * default page furniture with each piece's variant (D23).
 */
export type DocumentType = { name: DocumentTypeName; pageModel: PageModel; pageSize: string; furniture: FurnitureSet };

/**
 * The document types folio can build. This is the one place where a type sets
 * its page model and page furniture. The other D5 types are added by later
 * tickets (#15 one-pager, #16 deck).
 */
const BUILT_TYPES: { readonly [N in DocumentTypeName]?: DocumentType } = {
  report: {
    name: "report",
    pageModel: "flow",
    pageSize: "A4 portrait",
    furniture: { "running-footer": "plain", "confidentiality-mark": "plain", "page-number": "plain" },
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
