// T6: the layer rule check is a repository script. These tests run it as a
// subprocess on fixture components and on the real tree, and inspect only the
// exit code and the output.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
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

describe("layer rule check", () => {
  test("passes on the component styling, the base page styling and the page furniture", () => {
    const run = checkLayerRule("src/components", "src/render.ts", "src/furniture.ts");
    expect(run.stderr).toBe("");
    expect(run.exitCode).toBe(0);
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
  });

  test("passes on roles, zero, keywords, percentages, unitless numbers and comments", () => {
    const run = checkLayerRule(join(fixtures, "allowed.ts"));
    expect(run.stderr).toBe("");
    expect(run.exitCode).toBe(0);
  });

  test("reports every hit of a folder, one line each", () => {
    const run = checkLayerRule(fixtures);
    expect(run.exitCode).toBe(1);
    expect(run.stderr.trim().split("\n")).toHaveLength(5 + 1);
  });

  test("fails on a path that does not exist", () => {
    const run = checkLayerRule(join(fixtures, "missing.ts"));
    expect(run.exitCode).toBe(2);
    expect(run.stderr).toContain("missing.ts");
  });
});
