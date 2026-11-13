// T1: the command is the test seam. Images and link addresses in a source:
// images are not built yet (D58 is second stage), so every Markdown image
// fails; a link may go only to an http, https or mailto address or to a #
// anchor in the document. Each problem is one file:line: line in the same run
// as the other source checks, and a failed check writes no output folder.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures", "addresses");

const BUILD_TIMEOUT_MS = 60_000;
const ALLOWED_LINKS = "a link goes to an http, https or mailto address, or to a # anchor in the document";

let workDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-addresses-"));
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

/** Copies a fixture into its own folder in the work folder and returns the copy's path. */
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

const errorLines = (stderr: string) => stderr.split("\n").filter((line) => line.startsWith("folio: "));

describe("images in a source", () => {
  test("a remote image, a local image, a reference image and an image in a named block each fail on their line, and no output is written", () => {
    const source = fixtureSource("images");
    const expected = ["127.0.0.1:8765", "lantern-south.png", "[shutter-picture].", "drawings/wick.png"].map((marker) => lineOf("images", marker));

    const run = folio("build", source);

    expect(run.exitCode).toBe(1);
    const reported = errorLines(run.stderr);
    expect(reported).toHaveLength(expected.length);
    expected.forEach((line, i) => {
      expect(reported[i]).toStartWith(`folio: ${source}:${line}: image`);
      expect(reported[i]).toContain("images are not built yet");
      expect(reported[i]).toContain("path");
      expect(reported[i]).toContain("description");
    });
    expect(reported[0]).toContain("http://127.0.0.1:8765/pixel.png");
    expect(reported[2]).toContain("pictures/shutter.png");
    expect(existsSync(join(workDir, "images", "images"))).toBe(false);
  });
});

describe("link addresses in a source", () => {
  test("a script, data or file address and a file path each fail on their line, in one run with raw HTML", () => {
    const source = fixtureSource("bad-links");
    const cases: [marker: string, address: string][] = [
      ["javascript:", "javascript:alert(document.domain)"],
      ["logs/lantern.txt", "logs/lantern.txt"],
      ["/etc/passwd", "/etc/passwd"],
      ["<file:", "file:///etc/hosts"],
      ["data:text", "data:text/html,lantern"],
      ["[stores]: ", "vbscript:msgbox"],
    ];

    const run = folio("build", source);

    expect(run.exitCode).toBe(1);
    const reported = errorLines(run.stderr);
    for (const [marker, address] of cases) {
      const line = lineOf("bad-links", marker);
      const found = reported.filter((text) => text.startsWith(`folio: ${source}:${line}: `));
      expect(found).toHaveLength(1);
      expect(found[0]).toContain(`"${address}"`);
      expect(found[0]).toContain(ALLOWED_LINKS);
    }
    expect(reported.some((text) => text.startsWith(`folio: ${source}:${lineOf("bad-links", "<span>")}: raw HTML`))).toBe(true);
    expect(reported).toHaveLength(cases.length + 1);
    expect(existsSync(join(workDir, "bad-links", "bad-links"))).toBe(false);
  });

  test(
    "http, https and mailto links, a # anchor, a reference link, an autolink, the contents list and a note marker still build",
    () => {
      const source = fixtureSource("good-links");

      const run = folio("build", source);

      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      expect(existsSync(join(workDir, "good-links", "good-links", "good-links.pdf"))).toBe(true);
    },
    BUILD_TIMEOUT_MS,
  );
});

describe("images and link addresses in a deck", () => {
  test("an image and a file link in slide regions each fail on their line", () => {
    const source = fixtureSource("deck");

    const run = folio("build", source);

    expect(run.exitCode).toBe(1);
    const reported = errorLines(run.stderr);
    expect(reported).toHaveLength(2);
    expect(reported[0]).toStartWith(`folio: ${source}:${lineOf("deck", "lantern-north.png")}: image`);
    expect(reported[1]).toStartWith(`folio: ${source}:${lineOf("deck", "keeper-log.md")}: `);
    expect(reported[1]).toContain(ALLOWED_LINKS);
    expect(existsSync(join(workDir, "deck", "deck"))).toBe(false);
  });
});
