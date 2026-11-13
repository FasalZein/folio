// Ticket #21 (D9, D23): the running header of a report shows, on each page,
// the title of the section that page belongs to. T1: `folio build` runs as a
// subprocess; the test reads only the PDF.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getDocumentProxy } from "unpdf";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixture = join(import.meta.dir, "fixtures", "running-header", "handbook.md");
const BUILD_TIMEOUT_MS = 60_000;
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

test(
  "each page's header shows the title of the section that page belongs to",
  async () => {
    const source = join(workDir, "handbook.md");
    copyFileSync(fixture, source);
    const run = Bun.spawnSync(["bun", cli, "build", source], { stdout: "pipe", stderr: "pipe" });
    expect(run.stderr.toString()).toBe("");
    expect(run.exitCode).toBe(0);
    const pages = await pageTexts(new Uint8Array(readFileSync(join(workDir, "handbook", "handbook.pdf"))));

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
    expect(pages.map((p) => p.header)).toEqual(expected);

    // The fixture covers each case the rule names.
    expect(expected[0], "a page before the first section shows nothing").toBe("");
    expect(starts.some((s) => s.length === 0) && expected.some((e, i) => e !== "" && starts[i]?.length === 0), "a page where no section starts").toBe(true);
    expect(starts.some((s) => s.length > 1), "a page where two sections start").toBe(true);
  },
  BUILD_TIMEOUT_MS,
);
