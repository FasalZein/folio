// T6: the layer rule check is a repository script. These tests run it as a
// subprocess on fixture components and on the real tree, and inspect only the
// exit code and the output.
import { describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const script = join(root, "scripts", "check-layer-rule.ts");
const fixtures = join("tests", "fixtures", "layer-rule");

function checkLayerRule(...paths: string[]) {
  const run = Bun.spawnSync(["bun", script, ...paths], { cwd: root, stdout: "pipe", stderr: "pipe" });
  return { exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
}

/** The 1-based line of the fixture that holds the marker text. */
function lineOf(file: string, marker: string): number {
  const lines = readFileSync(join(root, file), "utf8").split("\n");
  const index = lines.findIndex((line) => line.includes(marker));
  if (index < 0) throw new Error(`marker ${marker} not in ${file}`);
  return index + 1;
}

/** Runs the repository's own `check:layer` command (package.json) in a folder. */
function checkLayerCommand(cwd: string) {
  const run = Bun.spawnSync(["bun", "run", "check:layer"], { cwd, stdout: "pipe", stderr: "pipe" });
  return { exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
}

describe("layer rule check", () => {
  test("the check:layer command passes on every source file of the repository", () => {
    const run = checkLayerCommand(root);
    expect(run.stderr).not.toContain("hit(s)");
    expect(run.exitCode).toBe(0);
  });

  // A copy of the repository, so the test adds files without touching src/.
  test("the check:layer command finds new styling files with no edit to any list", () => {
    const copy = mkdtempSync(join(tmpdir(), "folio-layer-rule-"));
    try {
      for (const path of ["package.json", "scripts", "src"]) cpSync(join(root, path), join(copy, path), { recursive: true });
      const fixture = join(fixtures, "raw-colour.ts");
      const line = lineOf(fixture, "#1a2b3c");
      const text = readFileSync(join(root, fixture), "utf8");
      const component = join("src", "components", "new-component.ts");
      const pageStyling = join("src", "new-page-styling.ts");
      writeFileSync(join(copy, component), text.replaceAll("../../../src/components/", "./"));
      writeFileSync(join(copy, pageStyling), text.replaceAll("../../../src/components/", "./components/"));
      const run = checkLayerCommand(copy);
      expect(run.exitCode).toBe(1);
      expect(run.stderr).toContain(`${component}:${line}: raw colour "#1a2b3c"`);
      expect(run.stderr).toContain(`${pageStyling}:${line}: raw colour "#1a2b3c"`);
    } finally {
      rmSync(copy, { recursive: true, force: true });
    }
  });

  test("fails on a raw colour in each CSS form and names file and line", () => {
    const file = join(fixtures, "raw-colour.ts");
    const run = checkLayerRule(file);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${file}:${lineOf(file, "#1a2b3c")}: raw colour "#1a2b3c"`);
    expect(run.stderr).toContain(`${file}:${lineOf(file, "oklch(")}: raw colour "oklch("`);
    expect(run.stderr).toContain(`${file}:${lineOf(file, "rebeccapurple")}: raw colour "rebeccapurple"`);
  });

  test("fails on a font family name and names file and line", () => {
    const file = join(fixtures, "font-family.ts");
    const run = checkLayerRule(file);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${file}:${lineOf(file, "Hanken Grotesk")}: font family`);
  });

  test("fails on a raw size and names file and line", () => {
    const file = join(fixtures, "raw-size.ts");
    const run = checkLayerRule(file);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${file}:${lineOf(file, "12px")}: raw size "12px"`);
    // Only a container's whole size (100cqw, 100cqh, 100cqi, 100cqb) is allowed; a part of it or another container unit is a raw size.
    expect(run.stderr).toContain(`${file}:${lineOf(file, "50cqw")}: raw size "50cqw"`);
    expect(run.stderr).toContain(`${file}:${lineOf(file, "100cqmin")}: raw size "100cqmin"`);
  });

  test("fails on a raw size inside media query brackets and names file and line", () => {
    const file = join(fixtures, "raw-media.ts");
    const run = checkLayerRule(file);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${file}:${lineOf(file, "600px")}: raw size "600px"`);
  });

  test("fails on a raw colour passed through an interpolation and names file and line", () => {
    const file = join(fixtures, "raw-interpolation.ts");
    const run = checkLayerRule(file);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${file}:${lineOf(file, "#a1b2c3")}: raw colour "#a1b2c3"`);
  });

  // #73: a string inside the interpolation holds CSS punctuation; it must not end the declaration or start an at-rule.
  test("fails on a raw value after an interpolation whose string holds ; { } or @, and after a nested CSS template", () => {
    const file = join(fixtures, "raw-interpolation-punctuation.ts");
    const run = checkLayerRule(file);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${file}:${lineOf(file, "#a1a1a1")}: raw colour "#a1a1a1"`);
    expect(run.stderr).toContain(`${file}:${lineOf(file, "#b2b2b2")}: raw colour "#b2b2b2"`);
    expect(run.stderr).toContain(`${file}:${lineOf(file, "#c3c3c3")}: raw colour "#c3c3c3"`);
    expect(run.stderr).toContain(`${file}:${lineOf(file, "small")}: raw size "small"`);
    // A nested template literal is CSS, not code: a raw value after it is still a hit.
    expect(run.stderr).toContain(`${file}:${lineOf(file, "Fixture Sans")}: font family "Fixture Sans"`);
    expect(run.stderr).toContain(`${file}:${lineOf(file, "larger")}: raw size "larger"`);
  });

  test("passes on roles, zero, keywords, percentages, a container's whole size (100cqw), unitless numbers, comments, role interpolations and media types", () => {
    const run = checkLayerRule(join(fixtures, "allowed.ts"));
    expect(run.stderr).toBe("");
    expect(run.exitCode).toBe(0);
  });

  test("reports every hit of a folder, one line each", () => {
    const run = checkLayerRule(fixtures);
    expect(run.exitCode).toBe(1);
    expect(run.stderr.trim().split("\n")).toHaveLength(15 + 1);
  });

  test("fails on a path that does not exist", () => {
    const run = checkLayerRule(join(fixtures, "missing.ts"));
    expect(run.exitCode).toBe(2);
    expect(run.stderr).toContain("missing.ts");
  });
});
