// T1: the command is the test seam. These tests run `folio build` as a
// subprocess on fixture sources with named blocks (D16) and inspect only the
// PDF text, stderr, the exit code and the output folder.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractText, getDocumentProxy } from "unpdf";
import { decodePng } from "./reference-image";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures", "components");

const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load

let workDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-components-"));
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

/** PostScript names of the fonts in a PDF (see build.test.ts for the two keys Chrome uses). */
function embeddedFontNames(pdfPath: string): string[] {
  const raw = readFileSync(pdfPath).toString("latin1");
  return [...raw.matchAll(/\/(?:BaseFont|FontName)\s*\/(?:[A-Z]{6}\+)?([A-Za-z0-9_-]+)/g)].map((m) => m[1] ?? "");
}

type Pdf = Awaited<ReturnType<typeof getDocumentProxy>>;

/** Returns a lookup from the start of a text run to its x position on page 1. */
async function textX(pdf: Pdf): Promise<(start: string) => number> {
  const { items } = await (await pdf.getPage(1)).getTextContent();
  return (start) => {
    const item = items.find((i) => "str" in i && i.str.startsWith(start));
    if (item === undefined || !("transform" in item)) throw new Error(`no text run starts with: ${start}`);
    return item.transform[4];
  };
}

const gulfRoles: Record<string, string> = JSON.parse(readFileSync(join(import.meta.dir, "..", "styles", "gulf", "style.json"), "utf8")).roles;
const COLOUR_TOLERANCE = 2;
// A bar shorter than this many image rows is a dot, not an accent bar.
const MIN_BAR_ROWS = 10;
// The 2 px accent line is at least this many pixels wide in a page image; the
// edge pixels of text glyphs that happen to match the colour stand alone.
const MIN_LINE_PIXELS = 2;

/** The columns of each image row that show this colour in a run of line width: row -> "first-last". */
function lineColumns(png: string, hex: string): Map<number, string> {
  const image = decodePng(png);
  const colour = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const matches = (x: number, y: number) => colour.every((v, c) => Math.abs(image.rgba[(y * image.width + x) * 4 + c]! - v) <= COLOUR_TOLERANCE);
  const rows = new Map<number, string>();
  for (let y = 0; y < image.height; y++) {
    const runs: string[] = [];
    let start = -1;
    for (let x = 0; x <= image.width; x++) {
      const on = x < image.width && matches(x, y);
      if (on && start < 0) start = x;
      if (on || start < 0) continue;
      if (x - start >= MIN_LINE_PIXELS) runs.push(`${start}-${x - 1}`);
      start = -1;
    }
    if (runs.length > 0) rows.set(y, runs.join(" "));
  }
  return rows;
}

describe("callout named block", () => {
  // #124: the accent was a left border on the rounded card, so it bent with
  // the corners. Each accent colour must now print as one straight bar: every
  // image row that shows it shows it in the same columns.
  for (const [name, png] of [["callout", "callout-page-1.png"], ["callout-one-pager", "callout-one-pager-page-1.png"]] as const) {
    test(
      `the note and warning accents print as straight bars (${name})`,
      () => {
        const source = fixtureSource(name);
        const run = folio("build", source);
        expect(run.stderr).toBe("");
        expect(run.exitCode).toBe(0);
        for (const role of ["status-neutral", "status-caution"]) {
          const rows = lineColumns(join(workDir, name, png), gulfRoles[role]!);
          expect(rows.size).toBeGreaterThanOrEqual(MIN_BAR_ROWS);
          expect(new Set(rows.values()).size).toBe(1);
        }
      },
      BUILD_TIMEOUT_MS,
    );
  }

  test(
    "a valid callout builds and its Markdown text (emphasis, a list) is in the PDF",
    async () => {
      const source = fixtureSource("callout");

      const run = folio("build", source);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);

      const pdfPath = join(workDir, "callout", "callout.pdf");
      const pdf = await getDocumentProxy(new Uint8Array(readFileSync(pdfPath)));
      const { text } = await extractText(pdf, { mergePages: true });
      expect(text).toContain("The south lantern is unsafe after midnight.");
      expect(text).toContain("Close the shutter.");
      expect(text).toContain("Log the wick length.");
      expect(text).toContain("The invented supplier delivers oil on Tuesdays.");
      // The block markers and the Markdown markers are not printed as text.
      expect(text).not.toContain(":::");
      expect(text).not.toContain("type=");
      expect(text).not.toContain("*");
      expect(text).not.toContain("- Close");
      // The only emphasis in the fixture is inside the callout: Gulf's italic
      // face reaches the PDF only when that emphasis is rendered.
      expect(embeddedFontNames(pdfPath).some((name) => name.includes("Italic"))).toBe(true);
      // The list is rendered as a list: each item is its own line, indented
      // past the paragraph above it. (Chrome draws the bullets as shapes, not text.)
      expect(text).toMatch(/^Close the shutter\.$/m);
      expect(text).toMatch(/^Log the wick length\.$/m);
      const x = await textX(pdf);
      expect(x("Close the shutter.")).toBeGreaterThan(x("The south lantern"));
      expect(x("Log the wick length.")).toBe(x("Close the shutter."));
    },
    BUILD_TIMEOUT_MS,
  );

  test("an unknown component name fails the build with the file and the line", () => {
    const source = fixtureSource("unknown-component");
    const line = lineOf("unknown-component", ":::calloot");

    const run = folio("build", source);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${source}:${line}:`);
    expect(run.stderr).toContain(`${source}:${line}: component "calloot": unknown component`);
    expect(existsSync(join(workDir, "unknown-component"))).toBe(false);
  });

  test("an unknown attribute fails with the file, the line, the component, the field and the reason", () => {
    const source = fixtureSource("unknown-attribute");
    const line = lineOf("unknown-attribute", 'tone="loud"');

    const run = folio("build", source);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${source}:${line}: component "callout", field "tone": unknown field`);
    expect(existsSync(join(workDir, "unknown-attribute"))).toBe(false);
  });

  test("a wrong attribute value fails with the file, the line, the component, the field and the reason", () => {
    const source = fixtureSource("wrong-value");
    const line = lineOf("wrong-value", 'type="danger"');

    const run = folio("build", source);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${source}:${line}: component "callout", field "type": "danger" is not allowed`);
    // The reason lists the allowed values from the ticket's fixed set.
    expect(run.stderr).toContain("note");
    expect(run.stderr).toContain("warning");
    expect(existsSync(join(workDir, "wrong-value"))).toBe(false);
  });

  // D102: an empty callout prints nothing, so it is a source error at its line.
  test("a callout with an empty body fails with the file, the line and its own reason", () => {
    const source = fixtureSource("empty-callout");
    const line = lineOf("empty-callout", ":::callout");

    const run = folio("build", source);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toBe(`folio: ${source}:${line}: component "callout": the body is empty (write the note or warning between the opening and closing ::: lines)\n`);
    expect(existsSync(join(workDir, "empty-callout"))).toBe(false);
  });

  // Two colons at the start of a line make a one-line block, not a named
  // block: without this check the callout prints as plain text.
  test("a callout opened with two colons fails with the file, the line and the three-colon form", () => {
    const source = fixtureSource("two-colons");
    const line = lineOf("two-colons", '::callout{type="warning"}');

    const run = folio("build", source);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${source}:${line}: component "callout": opens with two colons`);
    expect(run.stderr).toContain(':::callout{type="warning"}');
    expect(existsSync(join(workDir, "two-colons"))).toBe(false);
  });

  // Without a closing ::: line the callout takes the rest of the document as its body.
  test("a callout with no closing line fails with the file and the opening line", () => {
    const source = fixtureSource("unclosed");
    const line = lineOf("unclosed", ":::callout");

    const run = folio("build", source);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${source}:${line}: component "callout": has no closing ::: line`);
    expect(existsSync(join(workDir, "unclosed"))).toBe(false);
  });

  // In a block quote every line of the callout, its closing line too, starts with "> ".
  test(
    "a closed callout in a block quote, and in a quote in a list item, builds",
    async () => {
      const source = fixtureSource("quoted");

      const run = folio("build", source);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);

      const pdf = await getDocumentProxy(new Uint8Array(readFileSync(join(workDir, "quoted", "quoted.pdf"))));
      const { text } = await extractText(pdf, { mergePages: true });
      expect(text).toContain("The quoted lantern is lit at dusk.");
      expect(text).toContain("The listed lantern needs a new wick.");
      expect(text).toContain("A closing paragraph.");
      expect(text).not.toContain(":::");
    },
    BUILD_TIMEOUT_MS,
  );

  test("a callout in a block quote with no closing line fails with the file and the opening line", () => {
    const source = fixtureSource("quoted-unclosed");
    const line = lineOf("quoted-unclosed", ":::callout");

    const run = folio("build", source);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${source}:${line}: component "callout": has no closing ::: line`);
  });

  // A closing line may start left of the opening colons, after a tab, or
  // right after the quote mark; each of these is a valid closing line.
  for (const name of ["indented-open", "tab-list", "quote-nospace-close"]) {
    test(
      `a closed callout whose closing line starts differently from its opening line builds (${name})`,
      async () => {
        const source = fixtureSource(name);

        const run = folio("build", source);
        expect(run.stderr).toBe("");
        expect(run.exitCode).toBe(0);

        const pdf = await getDocumentProxy(new Uint8Array(readFileSync(join(workDir, name, `${name}.pdf`))));
        const { text } = await extractText(pdf, { mergePages: true });
        expect(text).toContain("lantern is lit at dusk.");
        expect(text).toContain("A closing paragraph.");
        expect(text).not.toContain(":::");
      },
      BUILD_TIMEOUT_MS,
    );
  }

  // #57: a line that closes the five-colon inner callout closes the four-colon
  // outer one first, so an inner block with more colons than the block around
  // it can never be closed. The error names the inner block and the nesting
  // rule, whether or not the author wrote the inner block's closing line.
  for (const name of ["inner-more-colons", "inner-more-colons-closed"]) {
    test(`an inner callout with more colons than the outer one fails on the inner callout's line as wrong nesting (${name})`, () => {
      const source = fixtureSource(name);
      const inner = lineOf(name, ":::::callout");
      const outer = lineOf(name, "::::callout{");

      const run = folio("build", source);

      expect(run.exitCode).toBe(1);
      expect(run.stderr).toContain(
        `${source}:${inner}: component "callout": opens with ::::: inside a block that opens with ::::: a named block inside another needs fewer colons than the block around it`,
      );
      expect(run.stderr).not.toContain("has no closing");
      expect(run.stderr).not.toContain(`${source}:${outer}:`);
    });
  }

  // #57: the :::: line has the outer callout's colons, so it closes the outer
  // one; the inner callout, with fewer colons, is the open one. The same holds
  // for a callout in a deck region.
  for (const [name, outerMarker] of [["outer-longer-inner-open", '::::callout{type="note"}'], ["deck-region-longer", "::::statement"]] as const) {
    test(`an open inner callout in a closed outer block with more colons fails on the inner callout's line only (${name})`, () => {
      const source = fixtureSource(name);
      // The line above the inner callout's text: a marker such as ":::callout{" also matches "::::callout{".
      const inner = lineOf(name, "callout has no closing line.") - 1;
      const outer = lineOf(name, outerMarker);

      const run = folio("build", source);

      expect(run.exitCode).toBe(1);
      expect(run.stderr).toBe(`folio: ${source}:${inner}: component "callout": has no closing ::: line: a named block ends with a line of :::\n`);
      expect(run.stderr).not.toContain(`${source}:${outer}:`);
    });
  }

  // #57: the parser nests each open callout in the one before it and gives the
  // one ::: line to the first. The author left the first two open.
  test("three callouts where only the last has a closing line fail on the first two callouts' lines only", () => {
    const source = fixtureSource("three-open");
    const first = lineOf("three-open", "The first callout") - 1;
    const second = lineOf("three-open", "The second callout") - 1;

    const run = folio("build", source);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toBe(
      [first, second].map((line) => `folio: ${source}:${line}: component "callout": has no closing ::: line: a named block ends with a line of :::`).join("\n") + "\n",
    );
  });

  // #57: the ::: line in the code block ends the callout, so the code block
  // has no closing line in it. The build fails on the code block's line
  // instead of printing the rest of the code block as text.
  // #57 fix round 1: a colon line indented as a list item's code ends the callout too.
  for (const name of ["colons-in-list-code", "colons-in-ordered-list-code"]) {
    test(`a line of colons in a code block in a list item in a callout fails with the file and the code block's line (${name})`, () => {
      const source = fixtureSource(name);
      const code = lineOf(name, "```text");
      const colons = lineOf(name, "code") + 1;

      const run = folio("build", source);

      expect(run.exitCode).toBe(1);
      expect(run.stderr).toContain(
        `${source}:${code}: component "callout": the code block has no closing line before the line of colons on line ${colons}, which ends the named block`,
      );
      expect(existsSync(join(workDir, name))).toBe(false);
    });
  }

  // #81: the four-colon line in the inner callout's code block closes both callouts; the cut code block is the reason, not a missing ::: line.
  test("a line of colons in a code block of a callout nested in a callout fails on the code block's line only", () => {
    const name = "colons-in-nested-code";
    const source = fixtureSource(name);
    const code = lineOf(name, "```text");
    const run = folio("build", source);
    expect(run.exitCode).toBe(1);
    const lines = run.stderr.split("\n").filter((line) => line !== "");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toStartWith(`folio: ${source}:${code}: component "callout": the code block has no closing line before the line of colons on line ${code + 1}, which ends the named block`);
    expect(existsSync(join(workDir, name))).toBe(false);
  });

  // #81: the YAML parser stops a body with too many aliases; the build reports it at the block, quickly, with no stack trace.
  test("a fenced block body with nested aliases fails with the file and the line of its first alias", () => {
    const name = "yaml-alias-bomb";
    const source = fixtureSource(name);
    const started = performance.now();
    const run = folio("build", source);
    // A generous bound for a loaded host; the expanded body would hold 10^9 entries.
    expect(performance.now() - started).toBeLessThan(15_000);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toBe(`folio: ${source}:${lineOf(name, "b: &b")}: component "stat-row": body is not valid YAML: too many YAML aliases (*name): write the values out\n`);
    expect(existsSync(join(workDir, name))).toBe(false);
  });

  test("a line of colons in a code block in a callout fails with the file and the code block's line", () => {
    const source = fixtureSource("colons-in-code");
    const code = lineOf("colons-in-code", "```text");
    const colons = lineOf("colons-in-code", "Close the south shutter.") + 1;

    const run = folio("build", source);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(
      `${source}:${code}: component "callout": the code block has no closing line before the line of colons on line ${colons}, which ends the named block`,
    );
    expect(run.stderr).toContain("close the code block before that line, or give this block more colons than that line and each block around it more colons than the block it holds");
    expect(existsSync(join(workDir, "colons-in-code"))).toBe(false);
  });

  // The parser gives the one ::: line to the first, open callout and ends the
  // second callout there; the author left the first one open.
  for (const name of ["unclosed-then-closed", "deck-unclosed-then-closed"]) {
    test(`an open callout before a closed one fails on the open callout's line (${name})`, () => {
      const source = fixtureSource(name);
      const open = lineOf(name, ':::callout{type="note"}');
      const closed = lineOf(name, ':::callout{type="warning"}');

      const run = folio("build", source);

      expect(run.exitCode).toBe(1);
      expect(run.stderr).toContain(`${source}:${open}: component "callout": has no closing ::: line`);
      expect(run.stderr).not.toContain(`${source}:${closed}:`);
    });
  }
});
