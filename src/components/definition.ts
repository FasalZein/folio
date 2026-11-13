import type { Element, ElementContent } from "hast";
import type { BlockContent, DefinitionContent, Node } from "mdast";

// D10: a component is a definition: a name, a schema for its content, its
// allowed variants, and one renderer per output. D11 adds a PowerPoint renderer
// beside `html` later; renderers only map content and render it.

/** A field whose value is one of a fixed set of words. */
export type ChoiceField = { readonly kind: "choice"; readonly values: readonly [string, ...string[]]; readonly required: boolean };

/** The schema of a component's fields: field name to field rule. */
export type Schema = { readonly [field: string]: ChoiceField };

/** Field values that passed the schema check. */
export type FieldValues<S extends Schema> = {
  [K in keyof S]: S[K]["required"] extends true ? S[K]["values"][number] : S[K]["values"][number] | undefined;
};

/** Markdown inside a named block, kept as a Markdown tree. */
export type MarkdownBody = Array<BlockContent | DefinitionContent>;

/**
 * Checked component content. D12: it is plain data (field values and a
 * Markdown tree), so every renderer reads the same content.
 */
export type Content<S extends Schema> = { fields: FieldValues<S>; body: MarkdownBody };

export type HtmlRenderer<S extends Schema> = {
  /** Maps content to one HTML element. `markdown` renders the Markdown body. */
  render(content: Content<S>, markdown: (body: MarkdownBody) => ElementContent[]): Element;
  /**
   * All styling of the component, in one place. D14: it names roles only (the
   * CSS variables made from src/roles.ts), never a raw colour, font family or size.
   */
  css: string;
};

export type ComponentDefinition<S extends Schema> = {
  name: string;
  schema: S;
  /** The variants the component allows. A style picks one later (D48). */
  variants: readonly [string, ...string[]];
  renderers: { html: HtmlRenderer<S> };
};

/** Keeps the schema's literal values so that renderers see exact field types. */
export function defineComponent<const S extends Schema>(definition: ComponentDefinition<S>): ComponentDefinition<S> {
  return definition;
}

/** A checked component in the Markdown tree, ready for a renderer. */
export interface ComponentNode extends Node {
  type: "folioComponent";
  name: string;
  content: Content<Schema>;
}

declare module "mdast" {
  interface RootContentMap {
    folioComponent: ComponentNode;
  }
  interface BlockContentMap {
    folioComponent: ComponentNode;
  }
}
