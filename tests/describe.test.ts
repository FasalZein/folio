// D21, D50: `folio describe` prints help made from the component definitions.
// T1: the command runs as a subprocess. The expected fields come from each
// definition's schema, so the test follows the definitions and copies no help text.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractText, getDocumentProxy } from "unpdf";
import type { Field } from "../src/components/definition";
import { COMPONENTS } from "../src/components/index";

const cli = join(import.meta.dir, "..", "src", "cli.ts");

const BUILD_TIMEOUT_MS = 60_000;
// One `folio describe` subprocess; the per-name test runs one per component, so its
// budget grows with the component list (bun's 5 s default failed under host load).
const DESCRIBE_RUN_TIMEOUT_MS = 10_000;

let workDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-describe-"));
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

function folio(...args: string[]) {
  const run = Bun.spawnSync(["bun", cli, ...args], { stdout: "pipe", stderr: "pipe" });
  return { exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
}

/**
 * A whole document source around one printed example. The one place that
 * knows what a source needs besides its components (front matter, #14).
 */
function exampleDocument(example: string, name: string): string {
  const frontMatter = ["type: report", "style: gulf", "title: Example", "date: 2026-11-13", "status: draft", "confidentiality: Internal"];
  // A cover must be the first block of the body (D24, #31).
  if (name === "cover") return `---\n${frontMatter.join("\n")}\n---\n\n${example}\n\n# Example\n`;
  return `---\n${frontMatter.join("\n")}\n---\n\n# Example\n\n${example}\n`;
}

/** The component names that `folio describe` lists, one per line, before the blank line that starts the slide layouts. */
function listedNames(): string[] {
  const run = folio("describe");
  expect(run.exitCode).toBe(0);
  return run.stdout
    .split("\n\n")[0]!
    .trim()
    .split("\n")
    .map((line) => line.split(" ")[0] ?? "");
}

/** The printed example: every line after "example:". */
function printedExample(stdout: string): string {
  const marker = "\nexample:\n";
  const at = stdout.indexOf(marker);
  if (at < 0) throw new Error(`no example in:\n${stdout}`);
  return stdout.slice(at + marker.length).trimEnd();
}

/** The text values in example fields, which a renderer prints. Choice values only pick a shape. */
function textValues(fields: { readonly [field: string]: Field }, values: Readonly<Record<string, unknown>>): string[] {
  return Object.entries(fields).flatMap(([name, field]) => {
    const value = values[name];
    if (value === undefined) return [];
    if (field.kind === "text") return [String(value)];
    if (field.kind === "list") return (value as Record<string, unknown>[]).flatMap((item) => textValues(field.item, item));
    return [];
  });
}

/**
 * The text lines of a Markdown example body, as a reader sees them: without
 * the lines that open or close a named block, and without heading marks.
 */
function bodyText(body: string): string[] {
  return body
    .split("\n")
    .filter((line) => line.trim() !== "" && !line.startsWith(":"))
    .map((line) => line.replace(/^#+ /, ""));
}

/** Asserts one printed line per field: name, kind, required or optional, and allowed values. */
// Each list nests its item fields two spaces deeper, so the indent tells a
// field from an item field of the same name (the cover's label and its tiles' label, #31).
function expectFields(stdout: string, fields: { readonly [field: string]: Field }, indent = "  "): void {
  const lines = stdout.split("\n");
  for (const [name, field] of Object.entries(fields)) {
    const line = lines.find((l) => l.startsWith(`${indent}${name}: ${field.kind}, `));
    expect(line, `field "${name}"`).toBeDefined();
    expect(line).toContain(field.required ? "required" : "optional");
    if (field.kind === "choice") expect(line).toContain(`allowed: ${field.values.join(", ")}`);
    if (field.kind === "list") expectFields(stdout, field.item, `${indent}  `);
  }
}

describe("folio describe", () => {
  test("with no name it lists every component with its purpose", () => {
    expect(listedNames()).toEqual([...COMPONENTS.keys()]);
    const run = folio("describe");
    for (const definition of COMPONENTS.values()) {
      // A component cannot ship without a one-line purpose (D21).
      expect(definition.purpose.trim()).not.toBe("");
      expect(run.stdout).toContain(`${definition.name} (${definition.form}): ${definition.purpose}\n`);
    }
  });

  test("with a name it prints the component's fields and variants from its schema", () => {
    for (const name of listedNames()) {
      const definition = COMPONENTS.get(name);
      if (definition === undefined) throw new Error(`listed but not defined: ${name}`);
      const run = folio("describe", name);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      expectFields(run.stdout, definition.schema);
      expect(run.stdout).toContain(`variants: ${definition.variants.join(", ")}\n`);
    }
  }, DESCRIBE_RUN_TIMEOUT_MS * COMPONENTS.size);

  test("the stat row lists its three variants, plain, ruled and tiles", () => {
    const run = folio("describe", "stat-row");
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toContain("variants: plain, ruled, tiles\n");
  });

  test(
    "the printed example of every component builds and its text is in the PDF",
    async () => {
      for (const name of listedNames()) {
        const definition = COMPONENTS.get(name);
        if (definition === undefined) throw new Error(`listed but not defined: ${name}`);
        const source = join(workDir, `${name}.md`);
        writeFileSync(source, exampleDocument(printedExample(folio("describe", name).stdout), name));

        const run = folio("build", source);
        expect(run.stderr).toBe("");
        expect(run.exitCode).toBe(0);

        const pdf = await getDocumentProxy(new Uint8Array(readFileSync(join(workDir, name, `${name}.pdf`))));
        // A long line may wrap; the PDF text then breaks it with a newline.
        const text = (await extractText(pdf, { mergePages: true })).text.replace(/\s+/g, " ");
        // A component with a plain-text copy (a diagram, a chart) prints those words; its fields may hold a source, such as a flow source (#34).
        const expected = definition.plainText === undefined ? textValues(definition.schema, definition.example.fields) : definition.plainText(definition.example.fields);
        if (definition.form === "named-block") expected.push(...bodyText(definition.example.body));
        // An inline component prints its words: the text of the example with each :name[words] as its words.
        if (definition.form === "inline") expected.push(...bodyText(definition.example.body.replace(/:[a-z-]+\[([^\]]*)\]/g, "$1")));
        // The cover has no fields: it prints front matter values (#31), and only the cover prints the date.
        if (name === "cover") expected.push("2026-11-13");
        expect(expected.length).toBeGreaterThan(0);
        // A field that may mark words (the bar chart takeaway, D77) prints each :mark[words] as its words.
        for (const value of expected) expect(text).toContain(value.replace(/:mark\[([^\]]*)\]/g, "$1"));
      }
    },
    BUILD_TIMEOUT_MS * COMPONENTS.size,
  );

  test("an unknown name fails and lists the known components", () => {
    const run = folio("describe", "no-such-component");
    expect(run.exitCode).not.toBe(0);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain('unknown component "no-such-component"');
    for (const name of COMPONENTS.keys()) expect(run.stderr).toContain(name);
  });
});
