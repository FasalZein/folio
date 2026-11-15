import { visit, type Alias, type Document } from "yaml";

// #81: the yaml package reports an alias fault by throwing a ReferenceError
// from toJS, not in doc.errors: an alias that names no anchor, or aliases that
// expand past its limit (maxAliasCount, which bounds the work). A value that
// starts with *, such as Markdown emphasis (*Draft*), is an alias in YAML.

/** The yaml package's message when aliases would expand past its limit. */
const ALIAS_LIMIT_MESSAGE = "Excessive alias count";

/**
 * A parsed YAML document as plain values, or the reason it has none and the
 * source offset of the alias at fault. source: the text the document was
 * parsed from. Errors other than an alias fault are thrown.
 */
export function yamlValues(doc: Document, source: string): { value: unknown } | { reason: string; offset: number } {
  try {
    return { value: doc.toJS() };
  } catch (error) {
    if (!(error instanceof ReferenceError)) throw error;
    const aliases: Alias[] = [];
    visit(doc, { Alias: (_, node) => void aliases.push(node) });
    if (error.message.startsWith(ALIAS_LIMIT_MESSAGE)) return { reason: "too many YAML aliases (*name): write the values out", offset: aliases[0]?.range?.[0] ?? 0 };
    const unresolved = aliases.find((alias) => alias.resolve(doc) === undefined);
    const [start, end] = unresolved?.range ?? [0, 0];
    const written = source.slice(start, end).trim();
    return { reason: `* starts a YAML alias (*name), so ${written} reads as an alias with no anchor (&name): put text that starts with * in quotes, such as "${written}"`, offset: start };
  }
}
