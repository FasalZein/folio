import type { ComponentDefinition, FieldValues, Schema } from "./definition";

// D17: every component is checked against its schema before any rendering.
// The check takes plain field values, so each source form (the named block
// now, the fenced data form in #12) feeds the same check.

/** Where a component starts in a source. */
export type SourceLocation = { file: string; line: number };

/** One failed check: the component, the field (when one is at fault) and the reason. */
export type Problem = { component: string; field?: string; reason: string };

export type LocatedProblem = SourceLocation & Problem;

/** Fails a build. Its message holds one line per problem. */
export class ComponentCheckError extends Error {
  constructor(readonly problems: readonly LocatedProblem[]) {
    super(problems.map(formatProblem).join("\n"));
  }
}

/** "file:line: component "name", field "field": reason" */
export function formatProblem(p: LocatedProblem): string {
  const field = p.field === undefined ? "" : `, field "${p.field}"`;
  return `${p.file}:${p.line}: component "${p.component}"${field}: ${p.reason}`;
}

export type FieldCheck<S extends Schema> = { ok: true; values: FieldValues<S> } | { ok: false; problems: Problem[] };

/** Checks raw field values against a component's schema. */
export function checkFields<S extends Schema>(definition: ComponentDefinition<S>, raw: Readonly<Record<string, unknown>>): FieldCheck<S> {
  const component = definition.name;
  const known = Object.keys(definition.schema);
  const problems: Problem[] = [];
  for (const field of Object.keys(raw)) {
    if (!known.includes(field)) {
      problems.push({ component, field, reason: `unknown field (allowed: ${known.join(", ") || "none"})` });
    }
  }
  const values: Record<string, string | undefined> = {};
  for (const [field, rule] of Object.entries(definition.schema)) {
    const value = raw[field];
    const allowed = rule.values.join(", ");
    if (value === undefined || value === null) {
      if (rule.required) problems.push({ component, field, reason: `missing (allowed: ${allowed})` });
      continue;
    }
    if (typeof value !== "string" || !rule.values.includes(value)) {
      problems.push({ component, field, reason: `${JSON.stringify(value)} is not allowed (allowed: ${allowed})` });
      continue;
    }
    values[field] = value;
  }
  // Every schema field was checked against its rule above.
  return problems.length > 0 ? { ok: false, problems } : { ok: true, values: values as FieldValues<S> };
}
