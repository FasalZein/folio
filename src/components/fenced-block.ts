import type { Code, RootContent } from "mdast";
import { isMap, isScalar, isSeq, LineCounter, parseDocument, type Node as YamlNode, type Scalar } from "yaml";
import { DATA_REF_TAG, DataRef, type DataFile } from "../data-file";
import { checkFields, fieldName, NUMBER, type FieldPath, type LocatedProblem, type SourceLocation } from "./check";
import type { ComponentDefinition, ComponentNode, Field, Schema } from "./definition";
import { yamlValues } from "../yaml-values";

// D16: components that hold data are fenced blocks: a code fence tagged with
// the component name and a short YAML data body. The research recommendation
// (doc-pipeline research 01, Q2) picks YAML, the form Mermaid made familiar.

/**
 * Checks one fenced block against its component's schema (D17). Returns a
 * checked component, or the code block unchanged after adding its problems.
 * A problem in the body names the source line of the faulty entry when the
 * YAML parser gives it, else the line where the block starts.
 */
export function fencedComponent(node: Code, definition: ComponentDefinition<Schema>, file: string, data: DataFile | undefined, problems: LocatedProblem[]): RootContent {
  const { start, end } = lineSpan(node);
  const component = definition.name;
  // Line 1 of the body is the line after the opening fence. Keep the line
  // inside the block: an error at the end of the body points past it.
  const sourceLine = (bodyLine: number): number => Math.min(Math.max(start + bodyLine, start), end);
  const at: SourceLocation = { file, line: start };

  const lineCounter = new LineCounter();
  // D20: "value: !data season.nights" takes a value from the data file by key.
  const doc = parseDocument(node.value, { lineCounter, customTags: [DATA_REF_TAG] });
  const [error] = doc.errors;
  if (error !== undefined) {
    problems.push({ file, line: error.linePos === undefined ? start : sourceLine(error.linePos[0].line), component, reason: `body is not valid YAML: ${yamlMessage(error.message)}` });
    return node;
  }

  const read = bodyFields(doc, node.value, definition);
  if ("reason" in read) {
    problems.push({ file, line: read.offset === undefined ? start : sourceLine(lineCounter.linePos(read.offset).line), component, reason: read.reason });
    return node;
  }
  const body = read.fields;

  const splits = splitNumbers(doc.contents, node.value, []);
  problems.push(
    ...splits.map(({ path, offset, text }) => ({ file, line: sourceLine(lineCounter.linePos(offset).line), component, field: fieldName(path), path, reason: `in a list in brackets, "${text}" reads as two values, ${text.replace(",", " and ")}; write a number with commas in quotes ("${text}") or one entry per line` })),
  );
  if (splits.length > 0) return node;

  const changed = changedNumbers(doc.contents, node.value, []).filter(({ path }) => ruleAt(definition.schema, path) !== undefined);
  problems.push(
    ...changed.map(({ path, offset, text, printed, value }) => ({ file, line: sourceLine(lineCounter.linePos(offset).line), component, field: fieldName(path), path, reason: `the unquoted number ${text} would print as ${printed}; ${quoteAdvice(ruleAt(definition.schema, path)!, text, value)}` })),
  );
  if (changed.length > 0) return node;

  const checked = checkFields(definition, body, data);
  if (!checked.ok) {
    problems.push(...checked.problems.map(({ fieldLine, ...problem }) => ({ file, line: problemLine(doc.contents, problem.path, fieldLine, lineCounter, sourceLine) ?? start, ...problem })));
    return node;
  }
  const fieldLines = Object.fromEntries(
    Object.keys(checked.values).flatMap((name) => {
      const offset = entryOffset(doc.contents, [name]);
      return offset === undefined ? [] : [[name, sourceLine(lineCounter.linePos(offset).line)]];
    }),
  );
  const result: ComponentNode = { type: "folioComponent", name: component, content: { fields: checked.values, body: [], fieldLines }, position: node.position };
  return result;
}

/** The first and last source line of the block; line 1 when the parser gave no position. */
function lineSpan(node: Code): { start: number; end: number } {
  if (node.position === undefined) return { start: 1, end: 1 };
  return { start: node.position.start.line, end: node.position.end.line };
}

/** The parser's first message line. It ends with " at line N, column M:" in body lines; the located text gives the source line instead. */
function yamlMessage(message: string): string {
  return (message.split("\n")[0] ?? "").replace(/ at line \d+, column \d+:$/, "");
}

/**
 * The body as fields, or the reason it is not fields, with the body offset of
 * the alias at fault (yamlValues). An empty body holds no fields, so the check
 * reports each missing one.
 */
function bodyFields(doc: ReturnType<typeof parseDocument>, source: string, definition: ComponentDefinition<Schema>): { fields: Record<string, unknown> } | { reason: string; offset?: number } {
  const read = doc.contents === null ? { value: {} } : yamlValues(doc, source);
  if ("reason" in read) return { reason: `body is not valid YAML: ${read.reason}`, offset: read.offset };
  const body = read.value;
  if (typeof body !== "object" || body === null || Array.isArray(body) || body instanceof DataRef) {
    return { reason: `the body must be fields, one "name: value" per line (fields: ${Object.keys(definition.schema).join(", ")})` };
  }
  return { fields: body as Record<string, unknown> };
}

/**
 * The source line of a problem: the line inside a block text value when the
 * problem names one, else the line of its deepest entry, else undefined (the
 * block's first line).
 */
function problemLine(root: YamlNode | null, path: FieldPath | undefined, fieldLine: number | undefined, lineCounter: LineCounter, sourceLine: (bodyLine: number) => number): number | undefined {
  if (path === undefined) return undefined;
  const textLine = fieldLine === undefined ? undefined : blockTextLine(root, path, fieldLine, lineCounter);
  if (textLine !== undefined) return sourceLine(textLine);
  const offset = entryOffset(root, path);
  return offset === undefined ? undefined : sourceLine(lineCounter.linePos(offset).line);
}

/**
 * D82: commas may group the digits of a chart value, but in a YAML flow list
 * an unquoted 14,900 is two numbers, 14 and 900, and the count of values can
 * still match. The source text tells them apart: two number items joined by
 * a comma with no space, the second exactly three digits. "[14, 900, 3]"
 * (with spaces) is three values. Each split names the item where its second
 * part starts, and the offset of its first part.
 */
function splitNumbers(node: unknown, source: string, path: FieldPath): { path: FieldPath; offset: number; text: string }[] {
  if (isMap(node)) return node.items.flatMap((pair) => (isScalar(pair.key) ? splitNumbers(pair.value, source, [...path, String(pair.key.value)]) : []));
  if (!isSeq(node)) return [];
  const found = node.items.flatMap((item, i) => splitNumbers(item, source, [...path, i]));
  if (!node.flow) return found;
  node.items.forEach((item, i) => {
    const first = numberRange(item);
    const next = numberRange(node.items[i + 1]);
    if (first === undefined || next === undefined) return;
    const second = source.slice(next[0], next[1]);
    if (source.slice(first[1], next[0]) === "," && /^\d{3}$/.test(second)) found.push({ path: [...path, i + 1], offset: first[0], text: `${source.slice(first[0], first[1])},${second}` });
  });
  return found;
}

/**
 * D98: a chart prints a value as written (D20, D82), but YAML reads an
 * unquoted 3.50 as 3.5 and a 20-digit number past the precision of a double,
 * so the printed text would differ from the source. Each such number names its
 * entry, its source offset, the source text and the text it would print. A
 * number that is not finite (1e400) is left to the number check, which says
 * it is too large. Only an unquoted YAML number gets here: a quoted value and
 * a data file value are text and print as written.
 */
function changedNumbers(node: unknown, source: string, path: FieldPath): { path: FieldPath; offset: number; text: string; printed: string; value: number }[] {
  if (isMap(node)) return node.items.flatMap((pair) => (isScalar(pair.key) ? changedNumbers(pair.value, source, [...path, String(pair.key.value)]) : []));
  if (isSeq(node)) return node.items.flatMap((item, i) => changedNumbers(item, source, [...path, i]));
  if (!isScalar(node) || typeof node.value !== "number" || !Number.isFinite(node.value) || !node.range) return [];
  const text = source.slice(node.range[0], node.range[1]);
  const printed = String(node.value);
  return text === printed ? [] : [{ path, offset: node.range[0], text, printed, value: node.value }];
}

/** The field kinds where D98 applies: a value printed as written. Another kind (a choice, a flag) or an unknown field keeps its own reason. */
const PRINTED_KINDS: readonly Field["kind"][] = ["text", "text-list", "number", "number-list"];

/** The rule of the value at a path in a body (a field, a list item, a field of an item), when D98 applies to it. */
function ruleAt(schema: Schema, path: FieldPath): Field | undefined {
  let rules: { readonly [field: string]: Field } | undefined = schema;
  let rule: Field | undefined;
  for (const step of path) {
    if (typeof step === "string") {
      rule = rules?.[step];
      rules = undefined;
    } else if (rule?.kind === "list") rules = rule.item;
    else if (rule?.kind !== "number-list" && rule?.kind !== "text-list") return undefined;
  }
  return rule !== undefined && rules === undefined && PRINTED_KINDS.includes(rule.kind) ? rule : undefined;
}

/**
 * D98: how to keep the source text. A text field takes any quoted text, and a
 * number field a quoted number in the form NUMBER reads ("3.50"). A number
 * field does not read other forms (1e3, .5, 0x1F) even in quotes, so there
 * the advice is the digits it would print, when they are a number it reads.
 */
function quoteAdvice(rule: Field, text: string, value: number): string {
  if ((rule.kind !== "number" && rule.kind !== "number-list") || NUMBER.test(text)) return `write it in quotes ("${text}") to print it as written`;
  const digits = Number.isInteger(value) ? BigInt(value).toString() : String(value);
  return `a number field takes digits, so write the number as it should print${NUMBER.test(digits) ? `, such as "${digits}"` : ""}`;
}

/** The source range of a YAML number item, or undefined for any other item. */
function numberRange(item: unknown): readonly [number, number, number] | undefined {
  return isScalar(item) && typeof item.value === "number" && item.range ? item.range : undefined;
}

/** The value of one step on a path: a field of a map or an item of a list, if it exists. */
function childAt(node: unknown, step: string | number): unknown {
  if (isMap(node)) return node.items.find((p) => isScalar(p.key) && p.key.value === step)?.value;
  return isSeq(node) && typeof step === "number" ? node.items[step] : undefined;
}

/**
 * The body line of one line of a block text value ("flow: |" and the lines
 * under it): line 1 is the line after the "|". Only a literal block keeps
 * every line where the source has it, so another value gives no line.
 */
function blockTextLine(root: YamlNode | null, path: FieldPath, fieldLine: number, lineCounter: LineCounter): number | undefined {
  const node = path.reduce<unknown>(childAt, root);
  if (!isScalar(node) || node.type !== "BLOCK_LITERAL" || !node.range) return undefined;
  return lineCounter.linePos(node.range[0]).line + fieldLine;
}

/**
 * The body offset of the deepest entry on the path that exists: the key of a
 * field or the start of a list item. A missing field points at the item or
 * field that should hold it; a missing top-level field has no entry.
 */
function entryOffset(root: YamlNode | null, path: FieldPath): number | undefined {
  let node: unknown = root;
  let offset: number | undefined;
  for (const step of path) {
    const entry = entryAt(node, step);
    if (entry === undefined) break;
    ({ node, offset } = entry);
  }
  return offset;
}

/** One step of entryOffset: the entry's value and the offset of its key or item, or undefined when it does not exist. */
function entryAt(node: unknown, step: string | number): { node: unknown; offset: number | undefined } | undefined {
  if (isMap(node)) {
    const pair = node.items.find((p) => isScalar(p.key) && p.key.value === step);
    return pair === undefined ? undefined : { node: pair.value, offset: (pair.key as Scalar).range?.[0] };
  }
  const item = isSeq(node) && typeof step === "number" ? node.items[step] : undefined;
  return item === undefined ? undefined : { node: item, offset: (item as YamlNode).range?.[0] };
}
