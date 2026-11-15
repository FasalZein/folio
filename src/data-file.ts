import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { isMap, LineCounter, parseDocument, type ScalarTag, type YAMLError } from "yaml";
import { FolioError } from "./errors";
import { FrontMatterError } from "./front-matter";
import { yamlValues } from "./yaml-values";

// D20: a source may name a data file (front matter key "data", D18). Text and
// component fields take values from it by key. folio does no arithmetic and no
// number formatting: a value prints exactly as the data file writes it.

/** A data file the front matter names: the path as written, and its values. */
export type DataFile = { ref: string; values: Readonly<Record<string, unknown>> };

/** The written form of a reference in running text: `:data[season.nights]` (a text directive). */
export const TEXT_REFERENCE_NAME = "data";

/** A reference to a value by key, read from a `!data season.nights` entry in a fenced body. */
export class DataRef {
  constructor(readonly key: string) {}
}

/** The YAML tag of a reference in a fenced body: `value: !data season.nights`. */
export const DATA_REF_TAG: ScalarTag = {
  tag: "!data",
  identify: (value) => value instanceof DataRef,
  resolve: (key) => new DataRef(key.trim()),
};

/** One help line on the reference forms, for `folio describe`. */
export const REFERENCE_HELP =
  'a text field takes a value from the data file (front matter key "data") by key: value: !data season.nights; in running text write :data[season.nights]';

/**
 * A data file that is not valid YAML or is not keys (an empty file, a list,
 * one value). Its message names the data file and the line. D99: a file that
 * holds only `{}` is keys, none of them, and is accepted, because a source
 * that names a missing key already fails.
 */
export class DataFileError extends FolioError {}

/**
 * Loads the data file that front matter names. A relative path resolves
 * against baseDir, the source's folder, like a style path. YAML's failsafe
 * schema reads every value as text, so "1.50" or "98%" stay as written. JSON
 * is valid YAML and reads the same way.
 */
export function loadDataFile(ref: string, baseDir: string, at: { file: string; line: number }): DataFile {
  const path = resolve(baseDir, ref);
  if (!existsSync(path) || !statSync(path).isFile()) {
    throw new FrontMatterError(at.file, [{ line: at.line, key: "data", reason: `data file not found: ${path}` }]);
  }
  const lineCounter = new LineCounter();
  const text = readFileSync(path, "utf8");
  const doc = parseDocument(text, { schema: "failsafe", lineCounter });
  const [error] = doc.errors;
  if (error !== undefined) throw notValidYaml(path, error);
  if (!isMap(doc.contents)) throw new DataFileError(`${path}:1: data file: must be keys, one "key: value" per line`);
  const read = yamlValues(doc, text);
  if ("reason" in read) throw new DataFileError(`${path}:${lineCounter.linePos(read.offset).line}: data file: not valid YAML: ${read.reason}`);
  return { ref, values: read.value as Record<string, unknown> };
}

/** A YAML parse error as one line: the data file, the error's line, and the parser's reason without its position. */
function notValidYaml(path: string, error: YAMLError): DataFileError {
  const message = (error.message.split("\n")[0] ?? "").replace(/ at line \d+, column \d+:$/, "");
  return new DataFileError(`${path}:${error.linePos?.[0].line ?? 1}: data file: not valid YAML: ${message}`);
}

/** A key's value as written, or the reason it has none. */
export type Lookup = { ok: true; value: string } | { ok: false; reason: string };

/**
 * Finds a key: names joined by dots (`season.nights`); a whole number picks a
 * list item, from 0 (`keepers.0.name`). Only one value can be used: a group
 * of values or a list fails, as does a missing key or a source with no data file.
 */
export function lookupKey(data: DataFile | undefined, key: string): Lookup {
  const named = `data key "${key}"`;
  if (data === undefined) return { ok: false, reason: `${named}: the source names no data file (add "data: <path>" to the front matter)` };
  if (!KEY_PATTERN.test(key)) return { ok: false, reason: `${named}: not a key (write names joined by dots, such as season.nights)` };
  // A step that finds nothing gives undefined, and every later step keeps it.
  const value = key.split(".").reduce<unknown>(childOf, data.values);
  if (value === undefined) return { ok: false, reason: `${named}: not found in data file ${data.ref}` };
  if (typeof value !== "string") return { ok: false, reason: `${named}: holds a group of values in data file ${data.ref}, not one value` };
  if (value === "") return { ok: false, reason: `${named}: has no value in data file ${data.ref}` };
  return { ok: true, value };
}

/** One or more names joined by dots; a name is not empty and holds no white space. */
const KEY_PATTERN = /^[^.\s]+(?:\.[^.\s]+)*$/;

/** One step down from a value: a list item by whole number, or a key of a group. */
function childOf(value: unknown, step: string): unknown {
  if (Array.isArray(value)) return /^\d+$/.test(step) ? value[Number(step)] : undefined;
  return isRecord(value) && Object.hasOwn(value, step) ? value[step] : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
