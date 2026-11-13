// T1: the command is the test seam. These tests run `folio build` as a
// subprocess on fixture sources with a fenced stat row (D16) and inspect only
// the PDF text, stderr, the exit code and the output folder.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractText, getDocumentProxy } from "unpdf";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures", "components");
const fixtureStyles = join(import.meta.dir, "fixtures", "styles");

const BUILD_TIMEOUT_MS = 60_000;

let workDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-stat-row-"));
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

describe("stat row fenced block", () => {
  test(
    "a valid stat row builds and the PDF holds each value and label",
    async () => {
      const source = fixtureSource("stat-row");

      const run = folio("build", source);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);

      const pdf = await getDocumentProxy(new Uint8Array(readFileSync(join(workDir, "stat-row", "stat-row.pdf"))));
      const { text } = await extractText(pdf, { mergePages: true });
      for (const [value, label] of [
        ["214", "Nights lit"],
        ["98%", "Wick checks on time"],
        ["3", "Shutters replaced"],
      ] as const) {
        // The PDF text reader starts a new line only when the next text moves down
        // far enough for the font size; under a large number (Gulf's 4rem) the
        // label can follow on the same text line. The value still starts a line
        // and its label still ends one.
        expect(text).toMatch(new RegExp(`^${value}\n?${label}$`, "m"));
      }
      // The data body is rendered, not printed as written.
      expect(text).not.toContain("value:");
      expect(text).not.toContain("label:");
      expect(text).not.toContain("stat-row");
      // A fenced block with an unknown tag stays an ordinary code block.
      expect(text).toContain("items: shown as written");
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "the style chooses the stat row variant: two styles that differ only in it give the same text and different page images (D26)",
    async () => {
      // harbour and harbour-ruled differ only in their stat row variant.
      const builds = await Promise.all(
        ["harbour", "harbour-ruled"].map(async (style) => {
          const dir = join(workDir, `variant-${style}`);
          mkdirSync(dir);
          const source = join(dir, "stat-row.md");
          copyFileSync(join(fixtures, "stat-row.md"), source);
          const run = folio("build", source, "--style", join(fixtureStyles, style));
          expect(run.stderr).toBe("");
          expect(run.exitCode).toBe(0);
          const pdf = await getDocumentProxy(new Uint8Array(readFileSync(join(dir, "stat-row", "stat-row.pdf"))));
          const { text } = await extractText(pdf, { mergePages: true });
          return { text, image: readFileSync(join(dir, "stat-row", "stat-row-page-1.png")) };
        }),
      );
      const [plain, ruled] = builds;
      if (plain === undefined || ruled === undefined) throw new Error("two builds expected");
      expect(ruled.text).toBe(plain.text);
      expect(ruled.image.equals(plain.image)).toBe(false);
    },
    BUILD_TIMEOUT_MS * 2,
  );

  test("a body that is not valid YAML fails with the file and the line", () => {
    const source = fixtureSource("stat-row-bad-body");
    const line = lineOf("stat-row-bad-body", '   - value: "98%"');

    const run = folio("build", source);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${source}:${line}: component "stat-row": `);
    expect(existsSync(join(workDir, "stat-row-bad-body"))).toBe(false);
  });

  test("a body that is a list, not named fields, fails with the file, the block's line and the field names", () => {
    const source = join(workDir, "stat-row-list-body.md");
    // The items, written without their "items:" field.
    writeFileSync(source, readFileSync(join(fixtures, "stat-row.md"), "utf8").replace(/^items:\n/m, ""));
    const line = lineOf("stat-row", "```stat-row");

    const run = folio("build", source);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${source}:${line}: component "stat-row": the body must be fields, one "name: value" per line (fields: items)`);
    expect(existsSync(join(workDir, "stat-row-list-body"))).toBe(false);
  });

  test("a missing required field fails with the file, the line, the component, the field and the reason", () => {
    const source = fixtureSource("stat-row-missing-field");
    // The second item has a value and no label; the line is that item's line.
    const line = lineOf("stat-row-missing-field", '- value: "98%"');

    const run = folio("build", source);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${source}:${line}: component "stat-row", field "items[1].label": missing`);
    expect(existsSync(join(workDir, "stat-row-missing-field"))).toBe(false);
  });

  test("a wrong field type fails with the file, the line, the component, the field and the reason", () => {
    const source = fixtureSource("stat-row-wrong-type");
    const line = lineOf("stat-row-wrong-type", "value: 98");

    const run = folio("build", source);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${source}:${line}: component "stat-row", field "items[1].value": 98 is not text`);
    expect(existsSync(join(workDir, "stat-row-wrong-type"))).toBe(false);
  });
});
