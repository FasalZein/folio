import { stringify } from "yaml";
import type { ComponentDefinition, ComponentForm, Field, Schema, WrittenNumber } from "./components/definition";
import { COMPONENTS } from "./components/index";
import { REFERENCE_HELP } from "./data-file";
import { NOTES } from "./deck";
import { PICTURE_FORM, PICTURE_PAGE_TYPES } from "./picture";
import { FolioError } from "./errors";
import { regionsOf, SLIDE_LAYOUT_NAMES, SLIDE_LAYOUTS } from "./slide-layouts";

// D21, D50: `folio describe` prints help that is made from the component
// definitions only, so the help cannot drift from the code.

/** `folio describe <name>` named no known component. */
export class UnknownComponentError extends FolioError {
  constructor(name: string) {
    super(`unknown component "${name}" (known: ${[...COMPONENTS.keys()].join(", ")})`);
  }
}

const FORM_TEXT: Record<ComponentForm, string> = {
  "named-block": "named block: :::name{field=\"value\"} Markdown text :::",
  fenced: "fenced block: a code fence tagged with the name, holding a YAML data body",
  inline: "inline: :name[words], placed as the purpose says; no {attributes}",
  "pipe-table": "pipe table: a Markdown pipe table; the first row is the header row, and :---, :---: or ---: under a header sets the alignment of its column",
};

/** D97: names the install check, so an agent that reads only describe finds it. */
const DOCTOR_LINE = "install check: run folio doctor before the first build; it checks the folio command, Chrome and each style's font files, and prints the fix for what is missing";

/** D109: the picture form, which is Markdown and no component. */
const PICTURE_LINE = `picture: ${PICTURE_FORM} on its own line in the body of a document of these types: ${PICTURE_PAGE_TYPES}; the path is relative to the source file and names a PNG or JPEG file; the description is required and is the alternative text; the optional "Caption" prints under the picture; the picture takes the column width. On a deck a picture stands alone in a slide region, with no caption, and shows whole inside the region`;

/** One line per component: "name (form): purpose"; then, after a blank line, one line per slide layout with its regions; then the picture line and the install check line. */
export function describeAll(): string {
  return [...[...COMPONENTS.values()].map((d) => `${d.name} (${d.form}): ${d.purpose}`), "", ...layoutLines(), "", PICTURE_LINE, DOCTOR_LINE].join("\n");
}

/** D13, D19: the slide layouts of a deck and their regions, made from the layout data (src/slide-layouts.ts), and the speaker notes block of every layout (#66). */
function layoutLines(): string[] {
  return [
    `slide layouts: a deck slide starts with ::slide{layout="<layout>"}, each region is a :::<region> block, and the slide's speaker notes go in a :::${NOTES} block`,
    ...SLIDE_LAYOUT_NAMES.map((name) => {
      const regions = regionsOf(name).map(([region, { required }]) => `${region} (${required ? "required" : "optional"})`);
      return `${name}: ${SLIDE_LAYOUTS[name].purpose}; regions: ${regions.join(", ")}`;
    }),
  ];
}

/** The fields of a component, and the data file help when a fenced component has a text field. */
function fieldsSection(definition: ComponentDefinition<Schema>): string[] {
  // An inline component (#29) has no fields: its words are its content.
  const fields = Object.keys(definition.schema).length === 0 ? ["fields: none"] : ["fields:", ...fieldLines(definition.schema, "  ")];
  return definition.form === "fenced" && hasTextField(definition.schema) ? [...fields, `data: ${REFERENCE_HELP}`] : fields;
}

/** The purpose, form, fields, variants and one valid example of one component. */
export function describeComponent(name: string): string {
  const definition = COMPONENTS.get(name);
  if (definition === undefined) throw new UnknownComponentError(name);
  return [
    `${definition.name}: ${definition.purpose}`,
    `form: ${FORM_TEXT[definition.form]}`,
    ...fieldsSection(definition),
    `variants: ${definition.variants.join(", ")}`,
    ...Object.entries(definition.variantHelp ?? {}).map(([variant, help]) => `  ${variant}: ${help}`),
    "example:",
    exampleSource(definition),
  ].join("\n");
}

/** The words after the head line of a field whose kind has a fixed help text. */
const FIELD_HINTS = {
  text: "",
  flag: ", true or false",
  month: ", written YYYY-MM",
  "text-list": ", one line of text per entry",
  "number-list": `, one number per entry, printed as written; commas may group the digits in threes ("14,900"); an entry takes a value from the data file by key: !data waits.harbour`,
  number: ", printed as written; commas may group the digits in threes (14,900); it takes a value from the data file by key: !data visits.minor-injury",
} as const;

/** "name: kind, required|optional[, allowed: ...]", with list item fields indented below. */
function fieldLines(fields: { readonly [field: string]: Field }, indent: string): string[] {
  return Object.entries(fields).flatMap(([name, field]) => {
    const head = `${indent}${name}: ${field.kind}, ${field.required ? "required" : "optional"}`;
    if (field.kind === "choice") return [`${head}, allowed: ${field.values.join(", ")}`];
    if (field.kind === "list") return [`${head}, each item has:`, ...fieldLines(field.item, `${indent}  `)];
    return [`${head}${FIELD_HINTS[field.kind]}`];
  });
}

/** Whether any field, or any list item field, holds text and so can take a value by key (D20). */
function hasTextField(fields: { readonly [field: string]: Field }): boolean {
  return Object.values(fields).some((field) => field.kind === "text" || field.kind === "number-list" || field.kind === "number" || (field.kind === "list" && hasTextField(field.item)));
}

/** The example in the component's source form (D16). */
function exampleSource(definition: ComponentDefinition<Schema>): string {
  switch (definition.form) {
    case "named-block": {
      const { fields, body } = definition.example;
      const attributes = Object.entries(fields)
        .filter(([, value]) => value !== undefined)
        .map(([field, value]) => `${field}=${quote(String(value))}`)
        .join(" ");
      // A block is closed only by its own closing line (#47), so a block that
      // holds named blocks is written with one colon more than they have.
      const inner = Math.max(2, ...body.split("\n").map((line) => /^:+/.exec(line)?.[0].length ?? 0));
      const fence = ":".repeat(inner + 1);
      return `${fence}${definition.name}{${attributes}}\n${body}\n${fence}`;
    }
    case "inline":
    case "pipe-table":
      return definition.example.body;
    case "fenced":
      // A checked number (#35) is written back as its number; one with group separators (D82) as its text, which YAML reads back as the same text.
      return `\`\`\`${definition.name}\n${stringify(definition.example.fields, (_key, value: unknown) => (isWrittenNumber(value) ? (value.written.includes(",") ? value.written : Number(value.written)) : value))}\`\`\``;
  }
}

function isWrittenNumber(value: unknown): value is WrittenNumber {
  return typeof value === "object" && value !== null && "written" in value && "value" in value;
}

/** An attribute value in quotes. Directive attributes have no escapes, so pick the quote the value does not hold. */
function quote(value: string): string {
  return value.includes('"') ? `'${value}'` : `"${value}"`;
}
