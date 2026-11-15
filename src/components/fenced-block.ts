import type { Code, RootContent } from "mdast";
import { isMap, isScalar, isSeq, LineCounter, parseDocument, type Node as YamlNode } from "yaml";
import { DATA_REF_TAG, DataRef, type DataFile } from "../data-file";
import { checkFields, fieldName, type FieldPath, type LocatedProblem, type SourceLocation } from "./check";
import type { ComponentDefinition, ComponentNode, Schema } from "./definition";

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
  const start = node.position?.start.line ?? 1;
  const end = node.position?.end.line ?? start;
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
    // The parser's message ends with " at line N, column M:" in body lines; the located text gives the source line instead.
    const message = (error.message.split("\n")[0] ?? "").replace(/ at line \d+, column \d+:$/, "");
    const line = error.linePos === undefined ? start : sourceLine(error.linePos[0].line);
    problems.push({ file, line, component, reason: `body is not valid YAML: ${message}` });
    return node;
  }

  // An empty body holds no fields, so the check reports each missing one.
  const body: unknown = doc.contents === null ? {} : doc.toJS();
  if (typeof body !== "object" || body === null || Array.isArray(body) || body instanceof DataRef) {
    problems.push({ ...at, component, reason: `the body must be fields, one "name: value" per line (fields: ${Object.keys(definition.schema).join(", ")})` });
    return node;
  }

  const splits = splitNumbers(doc.contents, node.value, []);
  if (splits.length > 0) {
    for (const { path, offset, text } of splits) {
      problems.push({ file, line: sourceLine(lineCounter.linePos(offset).line), component, field: fieldName(path), path, reason: `in a list in brackets, "${text}" reads as two values, ${text.replace(",", " and ")}; write a number with commas in quotes ("${text}") or one entry per line` });
    }
    return node;
  }

  const checked = checkFields(definition, body as Record<string, unknown>, data);
  if (!checked.ok) {
    for (const { fieldLine, ...problem } of checked.problems) {
      const textLine = fieldLine === undefined || problem.path === undefined ? undefined : blockTextLine(doc.contents, problem.path, fieldLine, lineCounter);
      const offset = problem.path === undefined ? undefined : entryOffset(doc.contents, problem.path);
      const line = textLine !== undefined ? sourceLine(textLine) : offset === undefined ? start : sourceLine(lineCounter.linePos(offset).line);
      problems.push({ file, line, ...problem });
    }
    return node;
  }
  const result: ComponentNode = { type: "folioComponent", name: component, content: { fields: checked.values, body: [] }, position: node.position };
  return result;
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
    const next = node.items[i + 1];
    if (!isScalar(item) || !isScalar(next) || typeof item.value !== "number" || typeof next.value !== "number" || !item.range || !next.range) return;
    const between = source.slice(item.range[1], next.range[0]);
    const second = source.slice(next.range[0], next.range[1]);
    if (between === "," && /^\d{3}$/.test(second)) found.push({ path: [...path, i + 1], offset: item.range[0], text: `${source.slice(item.range[0], item.range[1])},${second}` });
  });
  return found;
}

/**
 * The body line of one line of a block text value ("flow: |" and the lines
 * under it): line 1 is the line after the "|". Only a literal block keeps
 * every line where the source has it, so another value gives no line.
 */
function blockTextLine(root: YamlNode | null, path: FieldPath, fieldLine: number, lineCounter: LineCounter): number | undefined {
  let node: unknown = root;
  for (const step of path) {
    if (isMap(node)) node = node.items.find((p) => isScalar(p.key) && p.key.value === step)?.value;
    else if (isSeq(node) && typeof step === "number") node = node.items[step];
    else return undefined;
  }
  if (!isScalar(node) || node.type !== "BLOCK_LITERAL" || node.range === undefined || node.range === null) return undefined;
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
    if (isMap(node)) {
      const pair = node.items.find((p) => isScalar(p.key) && p.key.value === step);
      if (pair === undefined) break;
      offset = isScalar(pair.key) ? pair.key.range?.[0] : undefined;
      node = pair.value;
    } else if (isSeq(node) && typeof step === "number") {
      const item = node.items[step];
      if (item === undefined) break;
      offset = (item as YamlNode).range?.[0];
      node = item;
    } else {
      break;
    }
  }
  return offset;
}
