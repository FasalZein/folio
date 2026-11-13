// T1: the command is the test seam. These tests run `folio build` and
// `folio describe` as subprocesses on the card and grid named blocks (D16)
// and inspect only the PDF text, the page image, stderr, the exit code and
// the output folder.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractText, getDocumentProxy } from "unpdf";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures", "card-grid");
// T5: the stored reference image of the five-card grid in Gulf.
const REFERENCE_IMAGE = join(import.meta.dir, "reference", "card-grid-five-cards-gulf.png");
const BUILD_TIMEOUT_MS = 90_000;

let workDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-card-grid-"));
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

function folio(...args: string[]) {
  const run = Bun.spawnSync(["bun", cli, ...args], { stdout: "pipe", stderr: "pipe" });
  return { exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
}

/** Copies a fixture into its own work folder and returns the copy's path. */
function fixtureSource(name: string): string {
  const dir = join(workDir, name);
  mkdirSync(dir, { recursive: true });
  const source = join(dir, `${name}.md`);
  copyFileSync(join(fixtures, `${name}.md`), source);
  return source;
}

/** The 1-based line of the fixture that holds the marker text. */
function lineOf(name: string, marker: string): number {
  const lines = readFileSync(join(fixtures, `${name}.md`), "utf8").split("\n");
  const index = lines.findIndex((line) => line.includes(marker));
  if (index < 0) throw new Error(`marker not in fixture ${name}: ${marker}`);
  return index + 1;
}

/** Width and height of a PNG, from its IHDR chunk (PNG specification, section 11.2.2). */
function pngSize(path: string): { width: number; height: number } {
  const bytes = readFileSync(path);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

describe("card and grid", () => {
  test(
    "a grid of five cards of mixed span builds in Gulf on one A4 page with the text of every card",
    async () => {
      const source = fixtureSource("five-cards");
      const run = folio("build", source);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);

      const out = join(workDir, "five-cards", "five-cards");
      const pdf = await getDocumentProxy(new Uint8Array(readFileSync(join(out, "five-cards.pdf"))));
      expect(pdf.numPages).toBe(1);
      // A card line may wrap; the PDF text then breaks it with a newline.
      const text = (await extractText(pdf, { mergePages: true })).text.replace(/\s+/g, " ");
      // Every text line of the fixture body: labels, titles and short text.
      const body = readFileSync(join(fixtures, "five-cards.md"), "utf8").split("\n---\n")[1] ?? "";
      const lines = body
        .split("\n")
        .filter((line) => line.trim() !== "" && !line.startsWith(":"))
        .map((line) => line.replace(/^#+ /, ""));
      expect(lines.length).toBe(16);
      for (const line of lines) expect(text).toContain(line);

      // T5: the reference image is stored at the page image size.
      expect(existsSync(REFERENCE_IMAGE)).toBe(true);
      expect(pngSize(REFERENCE_IMAGE)).toEqual(pngSize(join(out, "five-cards-page-1.png")));
    },
    BUILD_TIMEOUT_MS,
  );

  test("a card with an unknown attribute fails with the file, the line, the component, the field and the reason", () => {
    const source = fixtureSource("unknown-attribute");
    const line = lineOf("unknown-attribute", 'tone="loud"');
    const run = folio("build", source);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${source}:${line}: component "card", field "tone": unknown field`);
    expect(existsSync(join(workDir, "unknown-attribute", "unknown-attribute"))).toBe(false);
  });

  test("a card that spans more columns than its grid has fails with the file, the line, the component, the field and the reason", () => {
    const source = fixtureSource("span-too-wide");
    const line = lineOf("span-too-wide", 'span="4"');
    const run = folio("build", source);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${source}:${line}: component "card", field "span": span 4 is wider than the grid (columns: 3)`);
    expect(existsSync(join(workDir, "span-too-wide", "span-too-wide"))).toBe(false);
  });

  // DESIGN.md (Gulf): at most one panel card per page. One grid is the part of a page the source shows.
  test("a second panel card in one grid fails on its line", () => {
    const source = fixtureSource("two-panels");
    const lines = readFileSync(join(fixtures, "two-panels.md"), "utf8").split("\n");
    const second = lines.findLastIndex((l) => l.includes('fill="panel"')) + 1;
    const run = folio("build", source);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${source}:${second}: component "card", field "fill": a second panel card in one grid`);
  });

  test("describe prints the grid example with four colons around three-colon cards", () => {
    const run = folio("describe", "grid");
    expect(run.exitCode).toBe(0);
    const example = run.stdout.slice(run.stdout.indexOf("\nexample:\n") + "\nexample:\n".length).trimEnd().split("\n");
    expect(example[0]).toMatch(/^::::grid\{columns="\d+"\}$/);
    expect(example.at(-1)).toBe("::::");
    expect(example.some((line) => line.startsWith(":::card{"))).toBe(true);
  });
});
