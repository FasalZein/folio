import { DataRef, lookupKey, type DataFile } from "../data-file";
import type { ComponentDefinition, Field, FieldValues, ItemField, ListField, Schema, TextListField, WrittenNumber } from "./definition";

// D17: every component is checked against its schema before any rendering.
// The check takes plain field values, so each source form (the named block
// and the fenced data form) feeds the same check.

/** Where a component starts in a source. */
export type SourceLocation = { file: string; line: number };

/** The way from a component's fields to one value: field names and list positions. */
export type FieldPath = readonly (string | number)[];

/**
 * One failed check: the component, the field (when one is at fault) and the
 * reason. `path` is the field as a path, so that a source form can find the
 * line of the faulty entry; `fieldLine` is a line inside that entry's text.
 */
export type Problem = { component: string; field?: string; path?: FieldPath; reason: string; fieldLine?: number };

export type LocatedProblem = SourceLocation & Problem;

/** "file:line: component "name", field "field": reason" */
export function formatProblem(p: LocatedProblem): string {
  const field = p.field === undefined ? "" : `, field "${p.field}"`;
  return `${p.file}:${p.line}: component "${p.component}"${field}: ${p.reason}`;
}

export type FieldCheck<S extends Schema> = { ok: true; values: FieldValues<S> } | { ok: false; problems: Problem[] };

/**
 * Checks raw field values against a component's schema. A text field whose
 * raw value is a DataRef takes the value of that key in the data file (D20).
 */
export function checkFields<S extends Schema>(definition: ComponentDefinition<S>, raw: Readonly<Record<string, unknown>>, data: DataFile | undefined): FieldCheck<S> {
  const problems: Problem[] = [];
  const values = checkRecord(definition.schema, raw, [], data, (path, reason) =>
    problems.push({ component: definition.name, field: fieldName(path), path, reason }),
  );
  if (problems.length > 0) return { ok: false, problems };
  // Every schema field was checked against its rule.
  const checked = values as FieldValues<S>;
  const crossField = definition.check?.(checked) ?? [];
  if (crossField.length > 0) return { ok: false, problems: crossField.map(({ path, reason, fieldLine }) => ({ component: definition.name, field: fieldName(path), path, reason, ...(fieldLine === undefined ? {} : { fieldLine }) })) };
  return { ok: true, values: checked };
}

type Report = (path: FieldPath, reason: string) => void;

/** YYYY-MM with a month from 01 to 12 (D79). */
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * A number as a chart value takes it (#35): an optional minus, digits, and
 * optional decimals; no unit. D82: commas may group the whole digits in
 * threes ("1,250,000"), with one to three digits before the first comma.
 */
export const NUMBER = /^-?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/;

/** Digits and commas with an optional minus and decimals: a number whose commas are misplaced, for its own reason (D82). */
const LOOSE_NUMBER = /^-?[\d,]*\d[\d,]*(\.\d+)?$/;

function checkRecord(rules: { readonly [field: string]: Field }, raw: Readonly<Record<string, unknown>>, at: FieldPath, data: DataFile | undefined, report: Report): Record<string, unknown> {
  reportUnknownFields(Object.keys(rules), raw, at, report);
  const values: Record<string, unknown> = {};
  for (const [field, rule] of Object.entries(rules)) {
    const path = [...at, field];
    const value = raw[field];
    if (isMissing(rule, value)) {
      if (rule.required) report(path, `missing (${expected(rule)})`);
      continue;
    }
    const checked = checkValue(rule, value, path, data, report);
    if (checked !== undefined) values[field] = checked;
  }
  return values;
}

function reportUnknownFields(known: string[], raw: Readonly<Record<string, unknown>>, at: FieldPath, report: Report): void {
  for (const field of Object.keys(raw)) {
    if (!known.includes(field)) report([...at, field], `unknown field (allowed: ${known.join(", ") || "none"})`);
  }
}

/** No value, or an empty text. */
function isMissing(rule: Field, value: unknown): boolean {
  return value === undefined || value === null || (rule.kind === "text" && value === "");
}

/** Returns the checked value, or undefined after reporting a problem. */
function checkValue(rule: Field, value: unknown, path: FieldPath, data: DataFile | undefined, report: Report): unknown {
  if (value instanceof DataRef) return checkDataRef(rule, value, path, data, report);
  const check = VALUE_CHECKS[rule.kind] as ValueCheck<Field>;
  return check(rule, value, path, data, report);
}

/** A data key (D20) as a field value: a number field and a text field take one. */
function checkDataRef(rule: Field, value: DataRef, path: FieldPath, data: DataFile | undefined, report: Report): unknown {
  if (rule.kind === "number") return checkNumber(value, path, data, report);
  if (rule.kind !== "text") {
    report(path, `takes no data key (only a text field does; ${expected(rule)})`);
    return undefined;
  }
  const found = lookupKey(data, value.key);
  if (found.ok) return found.value;
  report(path, found.reason);
  return undefined;
}

/** Checks a value that is not a data key against a rule of one kind. */
type ValueCheck<F extends Field> = (rule: F, value: unknown, path: FieldPath, data: DataFile | undefined, report: Report) => unknown;

/** A YAML body reads 98 or true as a number or a yes/no value, not text: the hint to write it in quotes, or undefined. */
function quotesHint(value: unknown): string | undefined {
  return typeof value === "number" || typeof value === "boolean" ? ` (write it in quotes: "${value}")` : undefined;
}

const VALUE_CHECKS: { readonly [K in Field["kind"]]: ValueCheck<Extract<Field, { kind: K }>> } = {
  choice: (rule, value, path, _data, report) => {
    if (typeof value === "string" && rule.values.includes(value)) return value;
    report(path, `${JSON.stringify(value)} is not allowed (${expected(rule)})`);
    return undefined;
  },
  text: (_rule, value, path, _data, report) => {
    if (typeof value === "string") return value;
    report(path, `${JSON.stringify(value)} is not text${quotesHint(value) ?? ""}`);
    return undefined;
  },
  flag: (_rule, value, path, _data, report) => {
    if (typeof value === "boolean") return value;
    report(path, `${JSON.stringify(value)} is not true or false (write true or false, without quotes)`);
    return undefined;
  },
  month: (rule, value, path, _data, report) => {
    if (typeof value === "string" && MONTH.test(value)) return value;
    report(path, `${JSON.stringify(value)} is not a month (${expected(rule)})`);
    return undefined;
  },
  "text-list": checkTextList,
  "number-list": (rule, value, path, data, report) => checkNumberList(rule.required, value, path, data, report),
  number: (_rule, value, path, data, report) => checkNumber(value, path, data, report),
  list: checkItemList,
};

/** A list that the rule says it needs, or undefined after its problem: not a list, or empty when required. */
function listOf(rule: TextListField | ListField, value: unknown, path: FieldPath, report: Report, needs: string): unknown[] | undefined {
  if (!Array.isArray(value)) {
    report(path, `${JSON.stringify(value)} is not a list (${expected(rule)})`);
    return undefined;
  }
  if (rule.required && value.length === 0) {
    report(path, `needs at least one ${needs} (${expected(rule)})`);
    return undefined;
  }
  return value;
}

function checkTextList(rule: TextListField, value: unknown, path: FieldPath, _data: DataFile | undefined, report: Report): string[] | undefined {
  const lines = listOf(rule, value, path, report, "line");
  if (lines === undefined) return undefined;
  const bad = lines.findIndex((line: unknown) => typeof line !== "string" || line === "");
  if (bad < 0) return lines as string[];
  reportBadLine(rule, lines[bad], [...path, bad], report);
  return undefined;
}

/** A line is plain text (D79): a data key there gets its own reason, and a YAML number or yes/no value the quotes hint of a text field. */
function reportBadLine(rule: TextListField, line: unknown, at: FieldPath, report: Report): void {
  if (line instanceof DataRef) report(at, "takes no data key (an item line is plain text; write the words in the line)");
  // The hint is built apart: lizard 1.24.1 loses its place in a template literal nested inside another.
  else report(at, `${JSON.stringify(line)} is not a line of text${quotesHint(line) ?? " (" + expected(rule) + ")"}`);
}

function checkItemList(rule: ListField, value: unknown, path: FieldPath, data: DataFile | undefined, report: Report): unknown[] | undefined {
  const list = listOf(rule, value, path, report, "item");
  if (list === undefined) return undefined;
  let failed = false;
  const reportItem: Report = (p, reason) => {
    failed = true;
    report(p, reason);
  };
  const items = list.map((item: unknown, i) => {
    if (isRecord(item)) return checkRecord(rule.item, item, [...path, i], data, reportItem);
    reportItem([...path, i], `${JSON.stringify(item)} is not an item (${expected(rule)})`);
    return undefined;
  });
  return failed ? undefined : items;
}

/**
 * #35: a list of numbers. Each entry follows the rule of one number
 * (writtenNumber). The checked entry keeps the text as written, so a data
 * file value "1.50" prints as 1.50.
 */
function checkNumberList(required: boolean, value: unknown, path: FieldPath, data: DataFile | undefined, report: Report): WrittenNumber[] | undefined {
  const rule = { kind: "number-list", required } as const;
  if (!Array.isArray(value)) {
    report(path, `${JSON.stringify(value)} is not a list (${expected(rule)})`);
    return undefined;
  }
  if (required && value.length === 0) {
    report(path, `needs at least one number (${expected(rule)})`);
    return undefined;
  }
  const numbers: WrittenNumber[] = [];
  value.forEach((entry: unknown, i) => {
    const checked = writtenNumber(entry, rule, [...path, i], data, report);
    if (checked !== undefined) numbers.push(checked);
  });
  return numbers.length === value.length ? numbers : undefined;
}

/** #36: one number, by the same rule as a number list entry. */
function checkNumber(value: unknown, path: FieldPath, data: DataFile | undefined, report: Report): WrittenNumber | undefined {
  return writtenNumber(value, { kind: "number", required: true }, path, data, report);
}

/**
 * One number of a chart (#35, #36): a YAML number, a number in quotes, or a
 * data key (D20) whose value is a number. D82: commas may group the digits in
 * threes ("14,900"); the value drops them and the text keeps them. A value
 * that is not finite (a YAML 1e400, a 400-digit number) fails here, at its field.
 */
function writtenNumber(entry: unknown, rule: Field, at: FieldPath, data: DataFile | undefined, report: Report): WrittenNumber | undefined {
  const written = entry instanceof DataRef ? dataNumberText(entry, rule, at, data, report) : plainNumberText(entry, rule, at, report);
  if (written === undefined) return undefined;
  const value = Number(written.replaceAll(",", ""));
  if (Number.isFinite(value)) return { written, value };
  report(at, TOO_LARGE);
  return undefined;
}

/** The text of a data key's value when it is a number, or undefined after its problem: the key is not found, or its value is not a number. */
function dataNumberText(entry: DataRef, rule: Field, at: FieldPath, data: DataFile | undefined, report: Report): string | undefined {
  const found = lookupKey(data, entry.key);
  if (!found.ok) {
    report(at, found.reason);
    return undefined;
  }
  if (NUMBER.test(found.value)) return found.value;
  report(at, `data key "${entry.key}" holds ${JSON.stringify(found.value)}, which is not a number (${expected(rule)})`);
  return undefined;
}

/** The text of a YAML number or a number in quotes, or undefined after its problem. */
function plainNumberText(entry: unknown, rule: Field, at: FieldPath, report: Report): string | undefined {
  const written = typeof entry === "number" ? String(entry) : typeof entry === "string" ? entry : undefined;
  if (written !== undefined && NUMBER.test(written)) return written;
  report(at, notNumberReason(entry, written, rule));
  return undefined;
}

/** Why a value that is not a data key is not a number: not finite, commas out of place (D82), or another value. */
function notNumberReason(entry: unknown, written: string | undefined, rule: Field): string {
  // A YAML number that is not finite has no JSON text (JSON.stringify gives null); String gives "Infinity".
  if (typeof entry === "number" && !Number.isFinite(entry)) return TOO_LARGE;
  if (isMisgrouped(written)) return `${JSON.stringify(written)} is not a number: commas must group the digits in threes, such as 14,900 or 1,250,000`;
  return `${JSON.stringify(entry)} is not a number (${expected(rule)})`;
}

/** Digits and commas that would be a number with its commas in the right places (D82). */
function isMisgrouped(written: string | undefined): boolean {
  return written !== undefined && written.includes(",") && LOOSE_NUMBER.test(written);
}

/** The reason for a number past the largest that JavaScript holds (about 1.8e308). */
const TOO_LARGE = "is too large to draw; give a value under 1e308";

/** The value a field rule expects, for a reason text, by the rule's kind. */
const EXPECTED: { readonly [K in Field["kind"]]: (rule: Extract<Field, { kind: K }>) => string } = {
  choice: (rule) => `allowed: ${rule.values.join(", ")}`,
  text: () => "text",
  flag: () => "true or false",
  month: () => 'a month written YYYY-MM, such as "2027-01"',
  "text-list": () => 'a list of text lines, such as ["Post the roles", "Interview"]',
  "number-list": () => 'a list of numbers, such as [21, 9.5, "1,250", !data waits.harbour]',
  number: () => "a number, such as 14,900 or 9.5, or !data visits.minor-injury",
  list: (rule) => `a list of items with the fields: ${Object.keys(rule.item).join(", ")}`,
};

function expected(rule: Field | ItemField): string {
  return (EXPECTED[rule.kind] as (rule: Field) => string)(rule);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** "items[1].label": field names joined with dots, list positions (from 0) in brackets. */
export function fieldName(path: FieldPath): string {
  return path.map((step, i) => (typeof step === "number" ? `[${step}]` : i === 0 ? step : `.${step}`)).join("");
}
