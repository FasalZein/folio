// T1: the command is the test seam. Images and link addresses in a source:
// a picture builds only on its own line in a document body, from a file
// (D109, tests/pictures.test.ts), so an image anywhere else, a reference image
// and a network address fail; a link may go only to an http, https or mailto address or to a #
// anchor in the document. Each problem is one file:line: line in the same run
// as the other source checks, and a failed check writes no output folder.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures", "addresses");

const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load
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
  test("an image in running text, a reference image and an image in a named block each fail on their line, and no output is written", () => {
    const source = fixtureSource("images");
    const expected = ["127.0.0.1:8765", "lantern-south.png", "[shutter-picture].", "drawings/wick.png"].map((marker) => lineOf("images", marker));

    const run = folio("build", source);

    expect(run.exitCode).toBe(1);
    const reported = errorLines(run.stderr);
    expect(reported).toHaveLength(expected.length);
    expected.forEach((line, i) => {
      expect(reported[i]).toStartWith(`folio: ${source}:${line}: picture`);
      expect(reported[i]).toContain('![description](path "Caption")');
    });
    expect(reported[0]).toContain("http://127.0.0.1:8765/pixel.png");
    expect(reported[0]).toContain("on its own line");
    expect(reported[2]).toContain("[shutter-picture]: write a picture with its path in place");
    expect(reported[3]).toContain("drawings/wick.png");
    expect(existsSync(join(workDir, "images", "images"))).toBe(false);
  });
});

describe("a network image at the command seam", () => {
  test(
    "a source with a network image exits non-zero and the listener records no request",
    async () => {
      const received: string[] = [];
      // Port 0: the system picks a free port.
      const listener = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch(request) {
          received.push(request.url);
          return new Response("not an image");
        },
      });
      try {
        const source = fixtureSource("network-image");
        writeFileSync(source, readFileSync(source, "utf8").replace("{port}", String(listener.port)));
        // An async run: a blocking run would stop the listener in this process from answering.
        const run = Bun.spawn(["bun", cli, "build", source], { stdout: "pipe", stderr: "pipe" });
        const [exitCode, stderr] = await Promise.all([run.exited, new Response(run.stderr).text()]);

        expect(exitCode).not.toBe(0);
        expect(stderr).toContain(`picture "http://127.0.0.1:${listener.port}/pixel.png": a picture is a PNG or JPEG file named by a path relative to the source file; a build loads nothing from the network`);
        expect(received).toEqual([]);
        expect(existsSync(join(workDir, "network-image", "network-image"))).toBe(false);
      } finally {
        listener.stop(true);
      }
    },
    BUILD_TIMEOUT_MS,
  );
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
    expect(reported[0]).toStartWith(`folio: ${source}:${lineOf("deck", "lantern-north.png")}: picture "lantern-north.png": a picture stands alone on its own line`);
    expect(reported[1]).toStartWith(`folio: ${source}:${lineOf("deck", "keeper-log.md")}: `);
    expect(reported[1]).toContain(ALLOWED_LINKS);
    expect(existsSync(join(workDir, "deck", "deck"))).toBe(false);
  });
});
