// D20: a source names a data file (front matter key "data", D18) and takes
// values from it by key. T1: the command is the test seam. These tests run
// `folio build` as a subprocess and inspect only the PDF text, stderr, the exit
// code and the output folder. Expected values come from the data file.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractText, getDocumentProxy } from "unpdf";
import { parse } from "yaml";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures", "data");
const DATA_FILE = "lantern.yaml";

const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load

let workDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-data-file-"));
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

/** Copies a fixture and the data file into a new folder and returns the source copy's path. */
function fixtureSource(name: string): string {
  const dir = mkdtempSync(join(workDir, `${name}-`));
  copyFileSync(join(fixtures, DATA_FILE), join(dir, DATA_FILE));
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

/** The season values as the data file writes them. The failsafe schema reads every value as text. */
function seasonValues(dataPath: string): { nights: string; "wick-checks": string; shutters: string; change: string } {
  return parse(readFileSync(dataPath, "utf8"), { schema: "failsafe" }).season;
}

async function pdfText(source: string): Promise<string> {
  const run = folio("build", source);
  expect(run.stderr).toBe("");
  expect(run.exitCode).toBe(0);
  const pdfPath = join(source.replace(/\.md$/, ""), "lantern.pdf");
  const pdf = await getDocumentProxy(new Uint8Array(readFileSync(pdfPath)));
  return (await extractText(pdf, { mergePages: true })).text;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Asserts the sentence and every stat row tile show the data file's values. */
function expectValues(text: string, season: ReturnType<typeof seasonValues>): void {
  expect(text).toContain(`The keeper lit the lamp on ${season.nights} nights.`);
  for (const [value, label] of [
    [season.nights, "Nights lit"],
    [season["wick-checks"], "Wick checks on time"],
    [season.shutters, "Shutters replaced"],
  ] as const) {
    // Gulf draws tiles (DESIGN.md, big number tile, label-top): the label is
    // a line of its own and the value follows it.
    expect(text).toMatch(new RegExp(`^${label}\n${escape(value)}`, "m"));
  }
  // A caption takes its value by key too: it follows the first tile's number,
  // on its own line or, under the large number, on the number's text line.
  expect(text).toMatch(new RegExp(`^Nights lit\n${escape(season.nights)}\n?${escape(season.change)}$`, "m"));
  // The references are replaced, not printed as written.
  expect(text).not.toContain(":data[");
  expect(text).not.toContain("!data");
}

describe("data file references", () => {
  test(
    "a stat row and a sentence take their values from the data file",
    async () => {
      const source = fixtureSource("lantern");
      expectValues(await pdfText(source), seasonValues(join(fixtures, DATA_FILE)));
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "changing the data file changes the output with no change to the source",
    async () => {
      const source = fixtureSource("lantern");
      const dataPath = join(source, "..", DATA_FILE);
      const sourceBefore = readFileSync(source, "utf8");
      const before = await pdfText(source);
      const old = seasonValues(dataPath);
      expectValues(before, old);

      writeFileSync(dataPath, readFileSync(dataPath, "utf8").replace(`nights: "${old.nights}"`, 'nights: "365"').replace(`wick-checks: ${old["wick-checks"]}`, "wick-checks: 71.50%"));
      const changed = seasonValues(dataPath);
      expect(changed.nights).not.toBe(old.nights);
      expect(changed["wick-checks"]).not.toBe(old["wick-checks"]);

      const after = await pdfText(source);
      expect(readFileSync(source, "utf8")).toBe(sourceBefore);
      expect(after).not.toBe(before);
      expectValues(after, changed);
      expect(after).not.toContain(`on ${old.nights} nights`);
      expect(after).not.toMatch(new RegExp(`^${old["wick-checks"]}$`, "m"));
    },
    2 * BUILD_TIMEOUT_MS,
  );

  test("a missing key fails with the file, the line and the key, for running text and a stat row in one run", () => {
    const source = fixtureSource("missing-key");

    const run = folio("build", source);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${source}:${lineOf("missing-key", ":data[season.lit]")}: data key "season.lit": not found in data file ${DATA_FILE}`);
    expect(run.stderr).toContain(
      `${source}:${lineOf("missing-key", "!data season.oil")}: component "stat-row", field "items[1].value": data key "season.oil": not found in data file ${DATA_FILE}`,
    );
    // The key that exists is not reported.
    expect(run.stderr).not.toContain("season.nights");
    expect(existsSync(source.replace(/\.md$/, ""))).toBe(false);
  });

  test("a data file that does not exist fails with the front matter line and the path", () => {
    const source = fixtureSource("missing-file");

    const run = folio("build", source);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${source}:${lineOf("missing-file", "data:")}: front matter, key "data": data file not found: ${join(source, "..", "no-such-file.yaml")}`);
    expect(existsSync(source.replace(/\.md$/, ""))).toBe(false);
  });

  test("a data file that is not valid YAML fails with the data file, its line and the reason", () => {
    const source = fixtureSource("lantern");
    const dataPath = join(source, "..", DATA_FILE);
    // Line 3 repeats the key of line 2; a YAML map takes each key once.
    writeFileSync(dataPath, "season:\n  nights: \"214\"\n  nights: \"215\"\n");

    const run = folio("build", source);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toStartWith(`folio: ${dataPath}:3: data file: not valid YAML: Map keys must be unique\n`);
    expect(existsSync(source.replace(/\.md$/, ""))).toBe(false);
  });

  // #81: the yaml package stops aliases that expand past its limit; the build reports it at the first alias, quickly, with no stack trace.
  test("a data file with nested aliases fails with the data file, the line of its first alias and the reason", () => {
    const source = fixtureSource("lantern");
    const dataPath = join(source, "..", DATA_FILE);
    const level = (name: string, item: string) => `${name}: &${name} [${Array(10).fill(item).join(",")}]`;
    const names = "abcdefghi".split("");
    writeFileSync(dataPath, names.map((name, i) => level(name, i === 0 ? '"x"' : `*${names[i - 1]}`)).join("\n") + "\n");
    const started = performance.now();
    const run = folio("build", source);
    // A generous bound for a loaded host; the expanded file would hold 10^9 entries.
    expect(performance.now() - started).toBeLessThan(15_000);
    expect(run.exitCode).toBe(1);
    // Line 1 sets the first anchor; line 2 holds the first alias.
    expect(run.stderr).toBe(`folio: ${dataPath}:2: data file: not valid YAML: too many YAML aliases (*name): write the values out\n`);
    expect(existsSync(source.replace(/\.md$/, ""))).toBe(false);
  });

  // The data file must hold keys (src/data-file.ts). An empty file and a list
  // fail before any reference is read, so even a source that takes no value fails.
  for (const [name, contents] of [
    ["an empty file", ""],
    ["a list", "- 214\n- 98%\n"],
  ] as const) {
    test(`a data file that holds no keys (${name}) fails with the data file and the reason, even when the source takes no value`, () => {
      const source = fixtureSource("no-references");
      const dataPath = join(source, "..", DATA_FILE);
      writeFileSync(dataPath, contents);

      const run = folio("build", source);

      expect(run.exitCode).toBe(1);
      expect(run.stderr).toBe(`folio: ${dataPath}:1: data file: must be keys, one "key: value" per line\n`);
      expect(existsSync(source.replace(/\.md$/, ""))).toBe(false);
    });
  }

  // Pinned as built today: an empty map is keys, none of them written. A
  // source that takes no value builds; a reference fails as a missing key.
  test(
    "a data file that is an empty map builds when the source takes no value",
    () => {
      const source = fixtureSource("no-references");
      writeFileSync(join(source, "..", DATA_FILE), "{}\n");

      const run = folio("build", source);

      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      expect(existsSync(join(source.replace(/\.md$/, ""), "no-references.pdf"))).toBe(true);
    },
    BUILD_TIMEOUT_MS,
  );

  // Only a text or number field takes a data key (src/components/check.ts): a
  // field with a fixed choice fails, even when the key holds an allowed value.
  test("a data key on a field with a fixed choice fails with the file, the line, the field and the allowed values", () => {
    const source = fixtureSource("choice-key");
    const dataPath = join(source, "..", DATA_FILE);
    writeFileSync(dataPath, readFileSync(dataPath, "utf8").replace("season:\n", "season:\n  fill: tile\n"));
    expect(seasonValues(dataPath)).toMatchObject({ fill: "tile" });

    const run = folio("build", source);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toBe(
      `folio: ${source}:${lineOf("choice-key", "!data season.fill")}: component "stat-row", field "items[0].fill": takes no data key (only a text field does; allowed: card, tile, panel)\n`,
    );
    expect(existsSync(source.replace(/\.md$/, ""))).toBe(false);
  });

  test("a reference that is not a dotted key fails with the file, the line and the key", () => {
    const source = fixtureSource("missing-key");
    // An empty name between two dots is not a key; the other two references stay as they are.
    writeFileSync(source, readFileSync(source, "utf8").replace(":data[season.lit]", ":data[season..lit]"));

    const run = folio("build", source);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(
      `${source}:${lineOf("missing-key", ":data[season.lit]")}: data key "season..lit": not a key (write names joined by dots, such as season.nights)`,
    );
    expect(existsSync(source.replace(/\.md$/, ""))).toBe(false);
  });

  test("a reference in a source with no data file fails with the file, the line and the key", () => {
    const source = fixtureSource("no-data-key");

    const run = folio("build", source);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${source}:${lineOf("no-data-key", ":data[season.nights]")}: data key "season.nights": the source names no data file`);
    expect(existsSync(source.replace(/\.md$/, ""))).toBe(false);
  });
});
