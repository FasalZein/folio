// T1: the command is the test seam. T3, D22, #60: text wider than the box it
// sits in (a tile, a card, a table cell, a chart's drawing) fails the build,
// on every document type; the text keeps the size of its role. These tests run
// `folio build` as a subprocess on fixture sources and inspect only stderr,
// the exit code and the output folder.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures", "box-fit");
// The harbour fixture style draws the stat row "plain": each stat grows to fit its value.
const plainStyle = join(import.meta.dir, "fixtures", "styles", "harbour");
const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load

let workDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-box-fit-"));
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

/** Copies a fixture into its own folder and returns the copy's path. */
function fixtureSource(name: string): string {
  const dir = join(workDir, name);
  mkdirSync(dir, { recursive: true });
  const source = join(dir, `${name}.md`);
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

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

describe("text wider than its box", () => {
  // Each fixture holds one value with no space that is wider than its tile.
  const tileCases = [
    { name: "one-pager", what: "a one-pager stat row tile", component: "stat-row", marker: "```stat-row", text: "1,248,200" },
    { name: "flow", what: "a flow document stat row tile", component: "stat-row", marker: "```stat-row", text: "1,248,200" },
    { name: "deck", what: "a deck slide stat row tile", component: "stat-row", marker: "```stat-row", text: "1,248,200" },
    { name: "cover", what: "a cover tile (D78)", component: "cover", marker: "```cover", text: "€1,148,200" },
  ];
  for (const { name, what, component, marker, text } of tileCases) {
    test(
      `${what}: the build fails the overflow check with file, line, component and the overflow, and writes nothing`,
      () => {
        const source = fixtureSource(name);
        const run = folio("build", source);
        expect(run.exitCode).not.toBe(0);
        expect(run.stderr).toMatch(new RegExp(`^folio: build check "overflow" failed: ${escape(source)}:${lineOf(name, marker)}: component "${component}": text "${escape(text)}" runs \\d+\\.\\d mm past the padding of its box \\(its tile, card or cell\\)`, "m"));
        // One problem per text and line: the cover's three equal tiles print one.
        expect(run.stderr.match(/past the padding of its box/g)).toHaveLength(1);
        expect(existsSync(join(workDir, name, name))).toBe(false);
      },
      BUILD_TIMEOUT_MS,
    );
  }

  // A box that grows to fit its text (the plain stat row) passes the page
  // content edge instead: the third value is cut at the page edge.
  const plainCases = [
    { name: "plain-one-pager", what: "a one-pager", failure: (line: number) => `page 1: component "stat-row" at line ${line} passes the right margin by \\d+\\.\\d mm` },
    { name: "plain-report", what: "a report", failure: (line: number) => `${escape(join(workDir, "plain-report", "plain-report.md"))}:${line}: component "stat-row": text "1,248,200,000,000,000,000" runs \\d+\\.\\d mm past the right margin` },
  ];
  for (const { name, what, failure } of plainCases) {
    test(
      `${what}: a plain stat row value that grows its stat past the page content edge fails the overflow check`,
      () => {
        const source = fixtureSource(name);
        const run = folio("build", source, "--style", plainStyle);
        expect(run.exitCode).not.toBe(0);
        expect(run.stderr).toMatch(new RegExp(`^folio: build check "overflow" failed: ${failure(lineOf(name, "\`\`\`stat-row"))}`, "m"));
        expect(existsSync(join(workDir, name, name))).toBe(false);
      },
      BUILD_TIMEOUT_MS,
    );
  }

  test(
    "a bar chart value label cut at the edge of its drawing fails the diagram fit check (#35)",
    () => {
      const source = fixtureSource("chart");
      const run = folio("build", source);
      expect(run.exitCode).not.toBe(0);
      expect(run.stderr).toMatch(new RegExp(`^folio: build check "diagram fit" failed: ${escape(source)}:${lineOf("chart", "```bar-chart")}: component "bar-chart": text "100 WWWW" runs \\d+\\.\\d px past the edge of its drawing`, "m"));
      expect(existsSync(join(workDir, "chart", "chart"))).toBe(false);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a value with a space wraps inside its tile and builds",
    () => {
      const run = folio("build", fixtureSource("wraps"));
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      expect(existsSync(join(workDir, "wraps", "wraps", "wraps.pdf"))).toBe(true);
    },
    BUILD_TIMEOUT_MS,
  );
});
