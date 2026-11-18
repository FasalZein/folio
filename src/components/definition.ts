import type { Element, ElementContent } from "hast";
import type { BlockContent, DefinitionContent, Node } from "mdast";
import type { SpaceRoleName } from "../roles";

// D10: a component is a definition: a name, a schema for its content, its
// allowed variants, and one renderer per output. D11 adds a PowerPoint renderer
// beside `html` later; renderers only map content and render it.

/** A field whose value is one of a fixed set of words. */
export type ChoiceField = { readonly kind: "choice"; readonly values: readonly [string, ...string[]]; readonly required: boolean };

/** A field whose value is free text. A required text field cannot be empty. */
export type TextField = { readonly kind: "text"; readonly required: boolean };

/** A field whose value is true or false: a YAML yes/no value in a fenced body. */
export type FlagField = { readonly kind: "flag"; readonly required: boolean };

/** D79: a field whose value is a month, written YYYY-MM ("2027-01"). The checked value keeps that text. */
export type MonthField = { readonly kind: "month"; readonly required: boolean };

/** D79: a field whose value is a list of text lines. A required one needs at least one line; no line may be empty. */
export type TextListField = { readonly kind: "text-list"; readonly required: boolean };

/**
 * Ticket #35: a field whose value is a list of numbers, such as the values of
 * a chart series. Each entry is a number, or a data key whose value is one
 * (D20). A required one needs at least one number.
 */
export type NumberListField = { readonly kind: "number-list"; readonly required: boolean };

/**
 * Ticket #36: a field whose value is one number, such as a ranked bar list
 * row's value: a number, or a data key whose value is one (D20).
 */
export type NumberField = { readonly kind: "number"; readonly required: boolean };

/**
 * A checked number: the text as the source or the data file writes it, which
 * is the text a renderer prints (D20: folio does no number formatting), and
 * its value, which places a mark on a chart.
 */
export type WrittenNumber = { readonly written: string; readonly value: number };

/** A field that can sit inside a list item. */
export type ItemField = ChoiceField | TextField | FlagField | MonthField | TextListField | NumberListField | NumberField;

/**
 * A field whose value is a list of items, each with the same fields. A
 * required list needs at least one item.
 */
export type ListField = { readonly kind: "list"; readonly item: { readonly [field: string]: ItemField }; readonly required: boolean };

export type Field = ItemField | ListField;

/** The schema of a component's fields: field name to field rule. */
export type Schema = { readonly [field: string]: Field };

/** The checked value of one field. */
type FieldValue<F extends Field> = F extends ChoiceField
  ? F["values"][number]
  : F extends TextField
    ? string
    : F extends FlagField
      ? boolean
      : F extends MonthField
        ? string
        : F extends TextListField
          ? string[]
          : F extends NumberListField
            ? WrittenNumber[]
            : F extends NumberField
            ? WrittenNumber
            : F extends ListField
            ? Array<FieldValues<F["item"]>>
            : never;

/** Field values that passed the schema check. */
export type FieldValues<S extends Schema> = {
  [K in keyof S]: S[K]["required"] extends true ? FieldValue<S[K]> : FieldValue<S[K]> | undefined;
};

/**
 * D16: the source form of a component. A named block (:::name{...} ... :::)
 * holds Markdown text; a fenced block (a code fence tagged with the component
 * name) holds a YAML data body. Ticket #29: an inline component is a text
 * directive of the same family as the data reference (:name[words]); it holds
 * the words in its brackets, and each says where it may stand. D103: a
 * Markdown pipe table is the data table.
 */
export type ComponentForm = "named-block" | "fenced" | "inline" | "pipe-table";

/** Markdown inside a named block, kept as a Markdown tree. A fenced block has none. */
export type MarkdownBody = Array<BlockContent | DefinitionContent>;

/**
 * Checked component content. D12: it is plain data (field values and a
 * Markdown tree), so every renderer reads the same content.
 */
export type Content<S extends Schema> = {
  fields: FieldValues<S>;
  body: MarkdownBody;
  /** The source line of each field of a fenced block, by field name, so a build check can name it (D129: a decision tree's flow line). A named block has none. */
  fieldLines?: Readonly<Record<string, number>>;
};

export type HtmlRenderer<S extends Schema, V extends string> = {
  /**
   * Maps content to one HTML element. `markdown` renders the Markdown body.
   * `place` is set for a component in a slide region (src/deck-render.ts),
   * with the box where the slide layout gives one; on a page it is undefined.
   * `bodyWidth` measures text as Chrome draws it in the body role (#118).
   */
  render(content: Content<S>, markdown: (body: MarkdownBody) => ElementContent[], place: Place | undefined, bodyWidth: BodyTextWidth): Element;
  /**
   * All styling of the component, in one place: one entry per variant, and a
   * page carries only the entry of the variant its style chooses (D26). D14:
   * it names roles only (the CSS variables made from src/roles.ts), never a
   * raw colour, font family or size. NoInfer: the variants list alone sets
   * the variant names, so every variant needs an entry and no other is allowed.
   * An entry may be a list of CSS blocks: a block shared by components (the
   * diagram card, src/diagram.ts DIAGRAM_CSS) is written once per page.
   */
  css: { readonly [K in NoInfer<V>]: string | readonly string[] };
};

/**
 * D21: the one valid example that `folio describe` prints, as plain data. The
 * command writes it in the component's source form. A named block holds
 * Markdown text; a fenced block has no body. NoInfer: the schema alone sets
 * the field types, and the example is checked against them.
 */
type FormAndExample<S extends Schema> =
  | { form: "named-block"; example: { fields: NoInfer<FieldValues<S>>; body: string } }
  | { form: "fenced"; example: { fields: NoInfer<FieldValues<S>> } }
  // The body is Markdown that shows the component in its place, such as above a heading.
  | { form: "inline"; example: { fields: NoInfer<FieldValues<S>>; body: string } }
  // D103: the body is the Markdown pipe table itself.
  | { form: "pipe-table"; example: { fields: NoInfer<FieldValues<S>>; body: string } };

export type ComponentDefinition<S extends Schema, V extends string = string> = FormAndExample<S> & {
  name: string;
  /** D21: one line that says what the component is for, printed by `folio describe`. */
  purpose: string;
  schema: S;
  /** The variants the component allows. A style chooses one; a source does not (D26). */
  variants: readonly [V, ...V[]];
  /**
   * What each variant draws, when variants draw different fields of the same
   * content (D10: the content is valid in every variant). `folio describe`
   * prints one line per variant under the variants line.
   */
  variantHelp?: { readonly [K in NoInfer<V>]: string };
  renderers: { html: HtmlRenderer<S, V> };
  /**
   * D17: the rules that tie fields together (a phase that ends before it
   * starts), checked after every field passed its own rule. Each problem names
   * the field at fault by its path, so the source form can give its line.
   */
  check?: (fields: NoInfer<FieldValues<S>>) => readonly FieldProblem[];
  /**
   * The PowerPoint plain-text copy of a fenced component (src/deck-pptx.ts),
   * until it is drawn natively: its text in the order its HTML drawing
   * prints it, so the text parity check (T4) holds. Without it, the copy is
   * the field values.
   */
  plainText?: (fields: NoInfer<FieldValues<S>>) => string[];
};

/**
 * D26: a part of the page whose variant a style chooses: every component, and
 * the endnote marker (src/endnote-marker.ts), which a source writes as [^1].
 * Its CSS holds one entry per variant.
 */
export type VariantStyling = {
  readonly name: string;
  readonly variants: readonly [string, ...string[]];
  readonly renderers: { readonly html: { readonly css: { readonly [variant: string]: string | readonly string[] } } };
};

/** A problem that a component's own check finds in checked fields. */
export type FieldProblem = {
  readonly path: readonly (string | number)[];
  readonly reason: string;
  /** The 1-based line inside a multi-line text field's value, when the problem is at one line of it (#34: a flow source). */
  readonly fieldLine?: number;
};

/** Keeps the schema's literal values and the variant names so that renderers see exact types. */
export function defineComponent<const S extends Schema, const V extends string>(definition: ComponentDefinition<S, V>): ComponentDefinition<S, V> {
  return definition;
}

/**
 * D81: the box that a slide layout gives a component's drawing, in slide body
 * sizes (the body role size times the slide type scale), so a drawing can be
 * laid out to fill it with its text at the role sizes.
 */
export type PlaceBox = { readonly width: number; readonly height: number; /** Each spacing step in slide body sizes: spacing steps stay in rem on a deck (D73). */ readonly space: Readonly<Record<SpaceRoleName, number>>; /** The body role's line height, in body sizes. */ readonly lineHeight: number };

/**
 * Where a slide places a component (src/deck-render.ts sets it on every slide
 * region; a page sets none): it is in a slide region (D90: a decision tree
 * keeps Pele's places there), and box is the box the layout gives its drawing,
 * where it gives one (D81: the chart card of the chart layout).
 */
export type Place = { readonly inSlideRegion: true; readonly box?: PlaceBox };

/**
 * #118: the width of one line of text in the body role as Chrome draws it
 * (the style's body font file, the body tracking), at a font size; the
 * width is in the size's unit (a chart measures in its SVG user units).
 */
export type BodyTextWidth = (text: string, size: number) => number;

/** A checked component in the Markdown tree, ready for a renderer. */
export interface ComponentNode extends Node {
  type: "folioComponent";
  name: string;
  content: Content<Schema>;
  /** Set by the deck renderer only (see Place). */
  place?: Place;
}

declare module "mdast" {
  interface RootContentMap {
    folioComponent: ComponentNode;
  }
  interface BlockContentMap {
    folioComponent: ComponentNode;
  }
}
