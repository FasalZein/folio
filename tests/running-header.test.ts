// Ticket #21 (D9, D23): the running header of a report shows, on each page,
// the title of the section that page belongs to. T1: `folio build` runs as a
// subprocess; the test reads only the PDF.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { copyFileSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getDocumentProxy } from "unpdf";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixture = join(import.meta.dir, "fixtures", "running-header", "handbook.md");
const gulfDir = join(import.meta.dir, "..", "styles", "gulf");
const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load
// The page-margin-top role of the gulf style, the style the fixture names.
const MARGIN_TOP_MM = 14;
const PT_PER_MM = 72 / 25.4;

let workDir: string;
beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-running-header-"));
});
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

type PageText = { header: string; body: string[] };

/** For each page: the text in the top margin, and the body text items in order. */
async function pageTexts(pdfBytes: Uint8Array): Promise<PageText[]> {
  const pdf = await getDocumentProxy(pdfBytes);
  const pages: PageText[] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const top = (page.view[3] ?? 0) - MARGIN_TOP_MM * PT_PER_MM;
    const { items } = await page.getTextContent();
    const texts = items.flatMap((item) => ("str" in item ? [{ str: item.str, y: item.transform[5] as number }] : []));
    pages.push({ header: texts.filter((t) => t.y > top).map((t) => t.str).join("").trim(), body: texts.filter((t) => t.y <= top).map((t) => t.str.trim()) });
  }
  return pages;
}

/** Builds a copy of the fixture (with --style when given) and returns its pages and the header each page must show. */
async function buildHandbook(name: string, style?: string): Promise<{ pages: PageText[]; starts: string[][]; expected: string[] }> {
  const source = join(workDir, `${name}.md`);
  copyFileSync(fixture, source);
  const run = Bun.spawnSync(["bun", cli, "build", source, ...(style === undefined ? [] : ["--style", style])], { stdout: "pipe", stderr: "pipe" });
  expect(run.stderr.toString()).toBe("");
  expect(run.exitCode).toBe(0);
  const pages = await pageTexts(new Uint8Array(readFileSync(join(workDir, name, `${name}.pdf`))));

  const titles = [...readFileSync(fixture, "utf8").matchAll(/^## (.+)$/gm)].map((m) => m[1] ?? "");
  // The page where each section heading sits in the body.
  const starts = pages.map((page) => titles.filter((title) => page.body.includes(title)));
  expect(starts.flat()).toEqual(titles);

  // A page shows the first section that starts on it; else the section in
  // force from an earlier page; before the first section, nothing.
  let current = "";
  const expected = starts.map((started) => {
    if (started.length > 0) current = started[started.length - 1] ?? "";
    return started[0] ?? current;
  });
  return { pages, starts, expected };
}

test(
  "each page's header shows the title of the section that page belongs to",
  async () => {
    const { pages, starts, expected } = await buildHandbook("handbook");
    expect(pages.map((p) => p.header)).toEqual(expected);

    // The fixture covers each case the rule names.
    expect(expected[0], "a page before the first section shows nothing").toBe("");
    expect(starts.some((s) => s.length === 0) && expected.some((e, i) => e !== "" && starts[i]?.length === 0), "a page where no section starts").toBe(true);
    expect(starts.some((s) => s.length > 1), "a page where two sections start").toBe(true);
  },
  BUILD_TIMEOUT_MS,
);

// With letter spacing on the label role, pdf.js reads "Tide Tables" in the
// header as "T i d e T a b l e s": it adds a space between spaced letters.
// The letters, without spaces, are the title.
test(
  "the header shows the section titles in a style that spaces the letters of its labels",
  async () => {
    const style = join(workDir, "tracked");
    cpSync(gulfDir, style, { recursive: true });
    const data = JSON.parse(readFileSync(join(style, "style.json"), "utf8"));
    data.roles.label.tracking = "0.2em";
    writeFileSync(join(style, "style.json"), JSON.stringify(data, null, 2));

    const { pages, expected } = await buildHandbook("tracked-handbook", style);
    const letters = (text: string) => text.replace(/\s+/g, "");
    expect(pages.map((p) => letters(p.header))).toEqual(expected.map(letters));
    expect(pages.some((p) => p.header !== letters(p.header)), "the PDF text has the added spaces this test is about").toBe(true);
  },
  BUILD_TIMEOUT_MS,
);
