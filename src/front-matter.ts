import { isMap, isScalar, LineCounter, parseDocument } from "yaml";
import { builtDocumentType, builtTypeNames, DOCUMENT_TYPE_NAMES, isDocumentTypeName, type DocumentType } from "./document-types";
import { FolioError } from "./errors";
import { yamlValues } from "./yaml-values";

// D18: a source starts with front matter: YAML between two "---" lines.
const REQUIRED_KEYS = ["type", "style", "title", "date", "status", "confidentiality"] as const;
// build.ts loads the data file and the kit (src/kit.ts).
const OPTIONAL_KEYS = ["kit", "data", "version"] as const;
const KEYS: readonly string[] = [...REQUIRED_KEYS, ...OPTIONAL_KEYS];
const FENCE = "---";

type TextKey = Exclude<(typeof REQUIRED_KEYS)[number], "type"> | (typeof OPTIONAL_KEYS)[number];
/** D25, D117: a source with a kit may leave out the style; then the kit's default style is used. */
type StyleOrKit = { style: string; kit?: string } | { style?: string; kit: string };

/** Checked front matter. `style` is a style name or a path, as written; `kit` is a kit register name or a path. */
export type FrontMatter = { type: DocumentType } & { [K in Exclude<TextKey, (typeof OPTIONAL_KEYS)[number] | "style">]: string } & {
  [K in Exclude<(typeof OPTIONAL_KEYS)[number], "kit">]?: string;
} & StyleOrKit;

/**
 * A source split in two. `body` is the Markdown with every front matter line
 * left empty, so that line numbers in the body stay true to the source file.
 * `keyLines` holds the source line of each front matter key, for later errors.
 */
export type SplitSource = { frontMatter: FrontMatter; body: string; keyLines: ReadonlyMap<string, number> };

type FrontMatterProblem = { line: number; key?: string; reason: string };

/** Fails a build. Its message holds one "file:line: front matter..." line per problem. */
export class FrontMatterError extends FolioError {
  constructor(file: string, problems: readonly FrontMatterProblem[]) {
    super(problems.map((p) => `${file}:${p.line}: front matter${p.key === undefined ? "" : `, key "${p.key}"`}: ${p.reason}`).join("\n"));
  }
}

const REQUIRED_LIST = `required keys: ${REQUIRED_KEYS.join(", ")}`;

/** Splits a source into checked front matter and its Markdown body, or throws one FrontMatterError with every problem. */
export function splitSource(markdown: string, file: string): SplitSource {
  const lines = markdown.split("\n");
  const isFence = (line: string | undefined) => line !== undefined && line.trimEnd() === FENCE;
  if (!isFence(lines[0])) {
    throw new FrontMatterError(file, [{ line: 1, reason: `missing: a source starts with a "---" line, its keys, and a closing "---" line (${REQUIRED_LIST})` }]);
  }
  const close = lines.findIndex((line, i) => i > 0 && isFence(line));
  if (close < 0) throw new FrontMatterError(file, [{ line: 1, reason: 'no closing "---" line' }]);

  // Line 1 of the YAML text is line 2 of the source.
  const sourceLine = (yamlLine: number) => yamlLine + 1;
  const lineCounter = new LineCounter();
  const yaml = lines.slice(1, close).join("\n");
  const doc = parseDocument(yaml, { lineCounter });
  const [error] = doc.errors;
  if (error !== undefined) {
    const message = (error.message.split("\n")[0] ?? "").replace(/ at line \d+, column \d+:$/, "");
    throw new FrontMatterError(file, [{ line: error.linePos === undefined ? 1 : sourceLine(error.linePos[0].line), reason: `not valid YAML: ${message}` }]);
  }
  if (doc.contents !== null && !isMap(doc.contents)) {
    throw new FrontMatterError(file, [{ line: 2, reason: `must be keys, one "key: value" per line (${REQUIRED_LIST})` }]);
  }

  // The source line of each key, for the problems below.
  const keyLines = new Map<string, number>();
  for (const pair of doc.contents?.items ?? []) {
    if (isScalar(pair.key) && pair.key.range !== undefined && pair.key.range !== null) {
      keyLines.set(String(pair.key.value), sourceLine(lineCounter.linePos(pair.key.range[0]).line));
    }
  }
  const read = yamlValues(doc, yaml);
  if ("reason" in read) throw new FrontMatterError(file, [{ line: sourceLine(lineCounter.linePos(read.offset).line), reason: `not valid YAML: ${read.reason}` }]);
  const data = (read.value ?? {}) as Record<string, unknown>;
  const problems: FrontMatterProblem[] = [];
  const report = (key: string, reason: string) => problems.push({ line: keyLines.get(key) ?? 1, key, reason });

  for (const key of Object.keys(data)) {
    if (!KEYS.includes(key)) report(key, `unknown key (allowed: ${KEYS.join(", ")})`);
  }
  const text = (key: TextKey): string | undefined => {
    const value = data[key];
    if (value === undefined || value === null || value === "") return undefined;
    if (typeof value === "string") return value;
    report(key, `${JSON.stringify(value)} is not text${typeof value === "number" || typeof value === "boolean" ? ` (write it in quotes: "${value}")` : ""}`);
    return undefined;
  };
  const isEmpty = (value: unknown) => value === undefined || value === null || value === "";
  for (const key of REQUIRED_KEYS) {
    // D25, D117: with a kit, the style may come from the kit's default style.
    if (key === "style" && !isEmpty(data.kit)) continue;
    if (isEmpty(data[key])) report(key, `missing (${REQUIRED_LIST})`);
  }
  const type = documentType(data.type, report);
  const values = {
    style: text("style"),
    title: text("title"),
    date: text("date"),
    status: text("status"),
    confidentiality: text("confidentiality"),
    kit: text("kit"),
    data: text("data"),
    version: text("version"),
  };
  if (problems.length > 0) throw new FrontMatterError(file, problems);

  const { style, kit, title, date, status, confidentiality } = values;
  // With no problems, the required keys hold text, the style or the kit is set, and the type is built.
  if (type === undefined || title === undefined || date === undefined || status === undefined || confidentiality === undefined) {
    throw new Error("front matter check passed with a required key unset");
  }
  const styleOrKit: StyleOrKit | undefined = style !== undefined ? { style, ...(kit === undefined ? {} : { kit }) } : kit !== undefined ? { kit } : undefined;
  if (styleOrKit === undefined) throw new Error("front matter check passed with neither a style nor a kit");
  const optional = Object.fromEntries((["data", "version"] as const).flatMap((key) => (values[key] === undefined ? [] : [[key, values[key]]])));
  const body = lines.map((line, i) => (i <= close ? "" : line)).join("\n");
  return { frontMatter: { type, title, date, status, confidentiality, ...optional, ...styleOrKit }, body, keyLines };
}

/** The built document type that `type` names, or undefined after reporting a problem. */
function documentType(value: unknown, report: (key: string, reason: string) => void): DocumentType | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const name = String(value);
  if (!isDocumentTypeName(name)) {
    report("type", `unknown document type ${JSON.stringify(value)} (known: ${DOCUMENT_TYPE_NAMES.join(", ")})`);
    return undefined;
  }
  const type = builtDocumentType(name);
  if (type === undefined) report("type", `document type "${name}" is not built yet (built: ${builtTypeNames().join(", ")})`);
  return type;
}
