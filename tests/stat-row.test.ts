// T1: the command is the test seam. These tests run `folio build` as a
// subprocess on fixture sources with a fenced stat row (D16) and inspect only
// the PDF text, stderr, the exit code and the output folder.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractText, getDocumentProxy } from "unpdf";
import { expectReferenceImages } from "./reference-image";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures", "components");
const fixtureStyles = join(import.meta.dir, "fixtures", "styles");

const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load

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

/** Each tile of the stat-row-tiles fixture: label, value, caption. */
const TILES = [
  ["Visits in 2026", "48,200", "up 12% on 2025"],
  ["Median wait", "19 min", "down from 27 min"],
  ["Seen within a day", "92%", "of walk-ins"],
  ["Evening slots", "1,340", "added since May"],
  ["Doctors on rota", "23", "three more than 2025"],
  ["Visits", "48,200", "in 2026, up 12%"],
  ["Clinics", "6", "two opened this year"],
] as const;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Builds a fixture in its own folder (named by tag) and returns its PDF text; the build must pass with no stderr. */
async function builtText(name: string, args: string[], tag = "gulf"): Promise<string> {
  const dir = join(workDir, `${name}-${tag}`);
  mkdirSync(dir, { recursive: true });
  const source = join(dir, `${name}.md`);
  copyFileSync(join(fixtures, `${name}.md`), source);
  const run = folio("build", source, ...args);
  expect(run.stderr).toBe("");
  expect(run.exitCode).toBe(0);
  const pdf = await getDocumentProxy(new Uint8Array(readFileSync(join(dir, name, `${name}.pdf`))));
  return (await extractText(pdf, { mergePages: true })).text;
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
        // Gulf draws tiles (DESIGN.md, big number tile, label-top): the label
        // comes first, then the value. The label is a line of its own.
        expect(text).toMatch(new RegExp(`^${label}\n${value}$`, "m"));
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

  test(
    "the tile variant in Gulf: each tile reads label, number, caption in that order (DESIGN.md, big number tile, label-top)",
    async () => {
      const text = await builtText("stat-row-tiles", []);
      for (const [label, value, caption] of TILES) {
        // The PDF text reader starts a new line only when the next text moves
        // down far enough for the font size: under a large number the caption
        // can follow on the number's text line. The label is a line of its own.
        expect(text).toMatch(new RegExp(`^${escape(label)}\n${escape(value)}\n?${escape(caption)}$`, "m"));
      }
      // The fill and lead fields pick a shape; they are not printed.
      for (const word of ["panel", "tile", "card", "true"]) expect(text).not.toMatch(new RegExp(`^${word}$`, "m"));
    },
    BUILD_TIMEOUT_MS,
  );

  // T5: the page equals its stored reference image, pixel for pixel.
  test("the tile variant in Gulf equals its stored reference image", () => expectReferenceImages("components/stat-row-tiles", "stat-row-tiles-gulf"), BUILD_TIMEOUT_MS);

  test(
    "the plain and ruled variants take the same content and draw each caption as text (D10)",
    async () => {
      for (const style of ["harbour", "harbour-ruled"]) {
        const text = await builtText("stat-row-tiles", ["--style", join(fixtureStyles, style)], style);
        for (const [label, value, caption] of TILES) {
          // plain and ruled draw the value first, then the label and the caption.
          expect(text).toMatch(new RegExp(`^${escape(value)}\n?${escape(label)}\n${escape(caption)}$`, "m"));
        }
      }
    },
    BUILD_TIMEOUT_MS * 2,
  );

  test("a fill outside card, tile and panel fails with the file, the line, the field and the allowed values", () => {
    const source = join(workDir, "stat-row-bad-fill.md");
    writeFileSync(source, readFileSync(join(fixtures, "stat-row-tiles.md"), "utf8").replace("fill: tile\n    lead: true", "fill: sand\n    lead: true"));
    const line = readFileSync(source, "utf8").split("\n").indexOf("    fill: sand") + 1;
    const run = folio("build", source);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${source}:${line}: component "stat-row", field "items[1].fill": "sand" is not allowed (allowed: card, tile, panel)`);
  });

  test("a lead that is not true or false fails with the file, the line, the field and the reason", () => {
    const source = join(workDir, "stat-row-bad-lead.md");
    writeFileSync(source, readFileSync(join(fixtures, "stat-row-tiles.md"), "utf8").replace("fill: panel\n    lead: true", "fill: panel\n    lead: big"));
    const line = readFileSync(source, "utf8").split("\n").indexOf("    lead: big") + 1;
    const run = folio("build", source);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${source}:${line}: component "stat-row", field "items[0].lead": "big" is not true or false`);
  });

  test("folio describe says which variant draws which stat field", () => {
    const run = folio("describe", "stat-row");
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toContain("variants: plain, ruled, tiles\n");
    for (const variant of ["plain", "ruled", "tiles"]) expect(run.stdout).toMatch(new RegExp(`^  ${variant}: .+$`, "m"));
    expect(run.stdout).toMatch(/^  tiles: .*fill.*lead/m);
  });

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
