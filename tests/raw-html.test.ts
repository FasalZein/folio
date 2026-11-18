// T1: the command is the test seam. D15: a source is Markdown only, so the
// checker rejects raw HTML (block HTML, inline tags, style blocks, comments)
// with the file and the line. HTML text in code is content and still builds.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractText, getDocumentProxy } from "unpdf";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures", "raw-html");

const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load

let workDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-raw-html-"));
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

/** Copies a fixture into the work folder and returns the copy's path. */
function fixtureSource(name: string): string {
  const source = join(workDir, `${name}.md`);
  copyFileSync(join(fixtures, `${name}.md`), source);
  return source;
}

function folio(...args: string[]) {
  const run = Bun.spawnSync(["bun", cli, ...args], { stdout: "pipe", stderr: "pipe" });
  return { exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
}

/** The 1-based line of the fixture that holds the marker text. */
function lineOf(name: string, marker: string): number {
  const lines = readFileSync(join(fixtures, `${name}.md`), "utf8").split("\n");
  const index = lines.findIndex((line) => line.includes(marker));
  if (index < 0) throw new Error(`marker not in fixture ${name}: ${marker}`);
  return index + 1;
}

/** The stderr lines that report raw HTML. */
function rawHtmlLines(stderr: string): string[] {
  return stderr.split("\n").filter((line) => line.includes(": raw HTML"));
}

describe("raw HTML in a source", () => {
  test("block HTML, an HTML comment and HTML in a named block body each fail with the file and the line, all in one run", () => {
    const source = fixtureSource("block-html");
    const lines = [lineOf("block-html", "<div"), lineOf("block-html", "<!--"), lineOf("block-html", "<aside>")];

    const run = folio("build", source);

    expect(run.exitCode).toBe(1);
    const reported = rawHtmlLines(run.stderr);
    expect(reported).toHaveLength(3);
    lines.forEach((line, i) => expect(reported[i]).toStartWith(`folio: ${source}:${line}: raw HTML`));
    expect(reported[1]).toContain("HTML comment");
    expect(existsSync(join(workDir, "block-html"))).toBe(false);
  });

  test("an inline tag fails with the file and the line, one line for the place", () => {
    const source = fixtureSource("inline-tag");
    const line = lineOf("inline-tag", "<span");

    const run = folio("build", source);

    expect(run.exitCode).toBe(1);
    const reported = rawHtmlLines(run.stderr);
    expect(reported).toHaveLength(1);
    expect(reported[0]).toStartWith(`folio: ${source}:${line}: raw HTML`);
    expect(reported[0]).toContain("<span");
    expect(existsSync(join(workDir, "inline-tag"))).toBe(false);
  });

  test("a style block fails with the file and the line", () => {
    const source = fixtureSource("style-block");
    const line = lineOf("style-block", "<style>");

    const run = folio("build", source);

    expect(run.exitCode).toBe(1);
    const reported = rawHtmlLines(run.stderr);
    expect(reported).toHaveLength(1);
    expect(reported[0]).toStartWith(`folio: ${source}:${line}: raw HTML`);
    expect(existsSync(join(workDir, "style-block"))).toBe(false);
  });

  test("the error names the way to a missing piece: a component, or a request for a new component or variant", () => {
    const run = folio("build", fixtureSource("style-block"));

    const [reported] = rawHtmlLines(run.stderr);
    expect(reported).toContain('"folio describe"');
    expect(reported).toContain("request a new component or variant");
  });

  test(
    "HTML text in inline code, fenced code and indented code, and an autolink, still build and print as text",
    async () => {
      const source = fixtureSource("html-as-code");

      const run = folio("build", source);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);

      const pdf = await getDocumentProxy(new Uint8Array(readFileSync(join(workDir, "html-as-code", "html-as-code.pdf"))));
      const { text } = await extractText(pdf, { mergePages: true });
      expect(text).toContain('<span class="wick">');
      expect(text).toContain('<div class="lantern">Fenced lantern markup</div>');
      expect(text).toContain("<p>Indented lantern markup</p>");
      expect(text).toContain("https://example.org/lanterns");
    },
    BUILD_TIMEOUT_MS,
  );
});
