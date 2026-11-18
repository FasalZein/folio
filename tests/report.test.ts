// T1: the command is the test seam. These tests run `folio build` as a
// subprocess on report sources with front matter (D18) and inspect only the
// PDF text per page, stderr, the exit code and the output folder.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractText, getDocumentProxy } from "unpdf";
import { parse } from "yaml";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures", "report");
const fixtureStyleDir = join(import.meta.dir, "fixtures", "styles", "harbour");

const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load

// D5: the document types of the first release, as front matter writes them.
const KNOWN_TYPES = ["report", "summary", "deck", "one-pager", "case-study", "technical-spec"];
// The front matter keys the ticket (#14) requires.
const REQUIRED_KEYS = ["type", "style", "title", "date", "status", "confidentiality"];

let workDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-report-"));
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

/** Copies a fixture into a folder of the work folder and returns the copy's path. */
function fixtureSource(name: string, folder = "."): string {
  const dir = join(workDir, folder);
  mkdirSync(dir, { recursive: true });
  const source = join(dir, `${name}.md`);
  copyFileSync(join(fixtures, `${name}.md`), source);
  return source;
}

function folio(...args: string[]) {
  const run = Bun.spawnSync(["bun", cli, ...args], { stdout: "pipe", stderr: "pipe" });
  return { exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
}

/** The front matter of a fixture, read as YAML. */
function frontMatterOf(name: string): Record<string, string> {
  const [, yaml = ""] = readFileSync(join(fixtures, `${name}.md`), "utf8").split(/^---$/m);
  return parse(yaml);
}

/** The 1-based line of the fixture that holds the marker text. */
function lineOf(name: string, marker: string): number {
  const lines = readFileSync(join(fixtures, `${name}.md`), "utf8").split("\n");
  const index = lines.findIndex((line) => line.includes(marker));
  if (index < 0) throw new Error(`marker not in fixture ${name}: ${marker}`);
  return index + 1;
}

/** The text of each page of a PDF, in page order. */
async function pageTexts(pdfPath: string): Promise<string[]> {
  const pdf = await getDocumentProxy(new Uint8Array(readFileSync(pdfPath)));
  const { text } = await extractText(pdf, { mergePages: false });
  expect(text).toHaveLength(pdf.numPages);
  return text;
}

/** "n / total" as a whole: "1 / 3" must not match inside "11 / 3". */
function pageNumber(n: number, total: number): RegExp {
  return new RegExp(`(?<!\\d)${n} / ${total}(?!\\d)`);
}

describe("report document type", () => {
  test(
    "a multi-page report carries the title, the page number of the total and the confidentiality mark on every page",
    async () => {
      const source = fixtureSource("report");
      const { title, confidentiality } = frontMatterOf("report");

      const run = folio("build", source);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);

      const pages = await pageTexts(join(workDir, "report", "report.pdf"));
      // The fixture is long enough to flow over more than two pages.
      expect(pages.length).toBeGreaterThan(2);
      const total = pages.length;
      pages.forEach((text, i) => {
        expect(text).toContain(title ?? "");
        expect(text).toMatch(pageNumber(i + 1, total));
        expect(text).toContain(confidentiality ?? "");
      });
      // The first and the last page by name (acceptance criterion 1).
      expect(pages[0]).toMatch(pageNumber(1, total));
      expect(pages[total - 1]).toMatch(pageNumber(total, total));
      // The front matter itself is not printed as text.
      expect(pages.join("\n")).not.toContain("type: report");
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "the style comes from front matter; a style path there is relative to the source",
    async () => {
      const { title } = frontMatterOf("harbour-style");
      // The fixture names ../styles/harbour.
      cpSync(fixtureStyleDir, join(workDir, "styles", "harbour"), { recursive: true });
      const source = fixtureSource("harbour-style", "sources");
      const fixture = JSON.parse(readFileSync(join(fixtureStyleDir, "style.json"), "utf8"));

      const run = folio("build", source);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);

      const pdfPath = join(workDir, "sources", "harbour-style", "harbour-style.pdf");
      const raw = readFileSync(pdfPath).toString("latin1");
      const fonts = [...raw.matchAll(/\/(?:BaseFont|FontName)\s*\/(?:[A-Z]{6}\+)?([A-Za-z0-9_-]+)/g)].map((m) => m[1] ?? "");
      expect(fonts.length).toBeGreaterThan(0);
      for (const font of fonts) expect(font.startsWith(fixture.roles.body.family.replaceAll(" ", ""))).toBe(true);
      expect((await pageTexts(pdfPath))[0]).toContain(title ?? "");
    },
    BUILD_TIMEOUT_MS,
  );

  test("an unknown document type fails, with the file and line, and lists the known types", () => {
    const source = fixtureSource("unknown-type");
    const line = lineOf("unknown-type", "type: memo");

    const run = folio("build", source);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${source}:${line}: front matter, key "type": unknown document type "memo"`);
    for (const type of KNOWN_TYPES) expect(run.stderr).toContain(type);
    expect(existsSync(join(workDir, "unknown-type"))).toBe(false);
  });

  // #81: YAML reads a value that starts with * as an alias; the build says so at its line, with no stack trace.
  test("a front matter value written as emphasis (*Draft*) fails with the file, the line and the advice to quote it", () => {
    const source = fixtureSource("emphasis-title");
    const run = folio("build", source);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toBe(
      `folio: ${source}:${lineOf("emphasis-title", "title:")}: front matter: not valid YAML: * starts a YAML alias (*name), so *Draft* reads as an alias with no anchor (&name): put text that starts with * in quotes, such as "*Draft*"\n`,
    );
    expect(existsSync(join(workDir, "emphasis-title"))).toBe(false);
  });

  test("a known document type that is not built yet fails with its own message", () => {
    const source = fixtureSource("not-built-type");
    const line = lineOf("not-built-type", "type: summary");

    const run = folio("build", source);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${source}:${line}: front matter, key "type": document type "summary" is not built yet`);
    expect(run.stderr).not.toContain("unknown document type");
    expect(existsSync(join(workDir, "not-built-type"))).toBe(false);
  });

  test("a missing required front matter key fails and names the key", () => {
    const source = fixtureSource("missing-key");
    const present = Object.keys(frontMatterOf("missing-key"));
    const missing = REQUIRED_KEYS.filter((key) => !present.includes(key));
    expect(missing).toEqual(["confidentiality"]);

    const run = folio("build", source);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${source}:1: front matter, key "confidentiality": missing`);
    expect(existsSync(join(workDir, "missing-key"))).toBe(false);
  });

  test("an unknown front matter key fails and names the key and its line", () => {
    const source = fixtureSource("unknown-key");
    const line = lineOf("unknown-key", "author:");

    const run = folio("build", source);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${source}:${line}: front matter, key "author": unknown key`);
    expect(existsSync(join(workDir, "unknown-key"))).toBe(false);
  });

  test("a source with no front matter fails and names the required keys", () => {
    const source = fixtureSource("no-front-matter");

    const run = folio("build", source);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${source}:1: front matter: missing`);
    for (const key of REQUIRED_KEYS) expect(run.stderr).toContain(key);
    expect(existsSync(join(workDir, "no-front-matter"))).toBe(false);
  });
});
