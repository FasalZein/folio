// Ticket #31 (D18, D22, D23, D24): a report opens with a cover, a fixed full
// page in the panel variant. T1: these tests run `folio build` on the
// fixtures in tests/fixtures/cover and read only the outputs.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getDocumentProxy } from "unpdf";
import { expectReferenceImages } from "./reference-image";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures", "cover");
const BUILD_TIMEOUT_MS = 120_000;

// The front matter values of tests/fixtures/cover/report.md.
const TITLE = "Shorter waits at every clinic, with more visits seen";
const COVER_VALUES = ["Internal", TITLE, "November 2026", "Final", "1.2"];
const FIRST_BODY_TEXT = "Opening paragraph of the body.";

let workDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-cover-"));
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

function folio(...args: string[]) {
  const run = Bun.spawnSync(["bun", cli, ...args], { stdout: "pipe", stderr: "pipe" });
  return { exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
}

function fixtureSource(name: string): string {
  const dir = join(workDir, name);
  mkdirSync(dir, { recursive: true });
  const source = join(dir, `${name}.md`);
  copyFileSync(join(fixtures, `${name}.md`), source);
  return source;
}

// The PDF reader may split words and spaces in its own places, so texts are compared without whitespace.
const letters = (text: string) => text.replace(/\s+/g, "");

/** The whole text of each page, margins included. */
async function pageTexts(pdfPath: string): Promise<string[]> {
  const pdf = await getDocumentProxy(new Uint8Array(readFileSync(pdfPath)));
  try {
    const texts: string[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const { items } = await (await pdf.getPage(n)).getTextContent();
      texts.push(items.map((item) => ("str" in item ? item.str + (item.hasEOL ? " " : "") : "")).join(""));
    }
    return texts;
  } finally {
    await pdf.loadingTask.destroy();
  }
}

describe("cover", () => {
  let pages: string[] = [];

  beforeAll(async () => {
    const source = fixtureSource("report");
    const run = folio("build", source);
    expect(run.stderr).toBe("");
    expect(run.exitCode).toBe(0);
    pages = await pageTexts(join(workDir, "report", "report", "report.pdf"));
  }, BUILD_TIMEOUT_MS);

  test("page 1 holds the front matter values and the body starts on page 2", () => {
    expect(pages.length).toBeGreaterThanOrEqual(3);
    for (const value of COVER_VALUES) expect(letters(pages[0]!)).toContain(letters(value));
    expect(letters(pages[0]!)).not.toContain(letters(FIRST_BODY_TEXT));
    expect(letters(pages[1]!)).toContain(letters(FIRST_BODY_TEXT));
  });

  test("page 1 holds no running header, footer or page number", () => {
    // The cover's text, and nothing else: the label, the title and the meta line.
    expect(letters(pages[0]!)).toBe(letters(`Internal ${TITLE} November 2026 · Final · 1.2`));
    // Page 2 carries the furniture, and its page number counts the cover.
    expect(pages[1]).toMatch(new RegExp(`2\\s*/\\s*${pages.length}`));
  });

  test("the contents page numbers equal the real pages with the cover in place", () => {
    for (const heading of ["Front desk questions", "Evening slots"]) {
      const entry = new RegExp(`${heading}\\s*(\\d+)`).exec(pages[1]!);
      expect(entry).not.toBeNull();
      // The section starts on the first page where its heading is followed by
      // body text. A running header names a section only on its first page or later.
      const real = pages.findIndex((text) => new RegExp(`${heading}\\s+(Opening|The keeper)`).test(text)) + 1;
      expect(Number(entry![1])).toBe(real);
    }
  });

  test(
    "the pages match the stored reference images (T5)",
    () => {
      expectReferenceImages("cover/report", "cover-report");
    },
    BUILD_TIMEOUT_MS,
  );
});

test(
  "a title too long for the cover fails the overflow check",
  () => {
    const run = folio("build", fixtureSource("long-title"));
    expect(run.exitCode).not.toBe(0);
    expect(run.stderr).toMatch(/build check "overflow" failed: cover page 1 at line 11: component "cover" at line 11 is clipped by \d+\.\d mm/);
  },
  BUILD_TIMEOUT_MS,
);
