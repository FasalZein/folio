// Ticket #20 (D9, D8, D45): the contents list prints the real page of each
// top-level heading, and the PDF carries a bookmark per top-level heading.
// T1: `folio build` runs as a subprocess; the test reads only the PDF.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getDocumentProxy } from "unpdf";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixture = join(import.meta.dir, "fixtures", "contents", "survey.md");

const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load
// Acceptance criterion 1 asks for a fixture of at least this many pages.
const MIN_PAGES = 8;
// The page-margin-top role of the gulf style, the style the fixture names.
// Text above it is the running header (#21), which repeats section titles.
const MARGIN_TOP_PT = (14 * 72) / 25.4;

/** The body text of each page: every text item below the top page margin, in order. */
async function bodyTexts(pdf: Awaited<ReturnType<typeof getDocumentProxy>>): Promise<string[]> {
  const texts: string[] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const top = (page.view[3] ?? 0) - MARGIN_TOP_PT;
    const { items } = await page.getTextContent();
    texts.push(items.flatMap((item) => ("str" in item && item.transform[5] <= top ? [item.str + (item.hasEOL ? "\n" : "")] : [])).join(""));
  }
  return texts;
}

let workDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-contents-"));
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

function folio(...args: string[]) {
  const run = Bun.spawnSync(["bun", cli, ...args], { stdout: "pipe", stderr: "pipe" });
  return { exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
}

/** The top-level headings ("## ...") of a source, in order. */
function sectionTitles(source: string): string[] {
  return [...source.matchAll(/^## (.+)$/gm)].map((m) => m[1] ?? "");
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Builds a source and returns the PDF bytes. */
function buildPdf(source: string, name: string): Uint8Array {
  const run = folio("build", source);
  expect(run.stderr).toBe("");
  expect(run.exitCode).toBe(0);
  return new Uint8Array(readFileSync(join(workDir, name, `${name}.pdf`)));
}

type Section = { title: string; printed: number; found: number };

/**
 * For each title: the number printed beside its contents entry, and the page
 * (1-based) where the heading text is found. The contents list comes before
 * every heading, so the first time a title appears is its entry and the second
 * time is the heading itself. Body text never holds a title.
 */
async function sections(pdfBytes: Uint8Array, titles: string[]): Promise<{ pages: number; sections: Section[] }> {
  const pdf = await getDocumentProxy(pdfBytes.slice());
  const text = await bodyTexts(pdf);
  const result = titles.map((title) => {
    const at: { page: number; after: string }[] = [];
    text.forEach((page, i) => {
      for (const m of page.matchAll(new RegExp(escape(title), "g"))) at.push({ page: i + 1, after: page.slice((m.index ?? 0) + title.length) });
    });
    expect(at.length, `"${title}" appears as an entry and as a heading`).toBe(2);
    const [entry, heading] = at as [(typeof at)[number], (typeof at)[number]];
    const printed = /^\s*(\d+)/.exec(entry.after)?.[1];
    expect(printed, `page number beside "${title}"`).toBeDefined();
    return { title, printed: Number(printed), found: heading.page };
  });
  return { pages: pdf.numPages, sections: result };
}

/** Every bookmark of a PDF, depth first, with the page (1-based) it points to. */
async function bookmarks(pdfBytes: Uint8Array): Promise<{ title: string; page: number }[]> {
  const pdf = await getDocumentProxy(pdfBytes.slice());
  type Item = { title: string; dest: string | unknown[] | null; items: Item[] };
  const found: { title: string; page: number }[] = [];
  const walk = async (items: Item[]) => {
    for (const item of items) {
      const dest = typeof item.dest === "string" ? await pdf.getDestination(item.dest) : item.dest;
      const ref = dest?.[0];
      const page = ref === undefined ? 0 : (await pdf.getPageIndex(ref as Parameters<typeof pdf.getPageIndex>[0])) + 1;
      found.push({ title: item.title, page });
      await walk(item.items);
    }
  };
  await walk(((await pdf.getOutline()) ?? []) as Item[]);
  return found;
}

describe("contents list", () => {
  test(
    "every entry's number is the page where its heading is found, and each top-level heading has a bookmark to that page",
    async () => {
      const source = join(workDir, "survey.md");
      copyFileSync(fixture, source);
      const titles = sectionTitles(readFileSync(source, "utf8"));
      expect(titles.length).toBeGreaterThan(0);

      const pdf = buildPdf(source, "survey");
      const { pages, sections: found } = await sections(pdf, titles);
      expect(pages).toBeGreaterThanOrEqual(MIN_PAGES);
      for (const s of found) expect(s.printed, s.title).toBe(s.found);
      // The headings spread over the document, so a wrong number cannot pass by luck.
      expect(new Set(found.map((s) => s.found)).size).toBeGreaterThan(MIN_PAGES / 2);

      const marks = await bookmarks(pdf);
      for (const s of found) {
        const mark = marks.find((m) => m.title === s.title);
        expect(mark, `bookmark for "${s.title}"`).toBeDefined();
        expect(mark?.page, `bookmark page of "${s.title}"`).toBe(s.found);
      }
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a page of text added before a heading moves its number on the next build",
    async () => {
      const source = join(workDir, "moved.md");
      const original = readFileSync(fixture, "utf8");
      writeFileSync(source, original);
      const titles = sectionTitles(original);
      const target = titles[Math.floor(titles.length / 2)] ?? "";
      const before = (await sections(buildPdf(source, "moved"), titles)).sections;

      // About one page of running text, inserted just before the target heading.
      const page = Array.from({ length: 14 }, (_, i) => `Added paragraph ${i + 1}. The keeper wrote a longer note on this night, about the wind, the tide and the boats that came in late. The note runs over several lines so that the added text fills about one page.`).join("\n\n");
      writeFileSync(source, original.replace(`\n## ${target}\n`, `\n${page}\n\n## ${target}\n`));
      const after = (await sections(buildPdf(source, "moved"), titles)).sections;

      for (const s of after) expect(s.printed, s.title).toBe(s.found);
      const index = titles.indexOf(target);
      after.forEach((s, i) => {
        const old = before[i]?.printed ?? 0;
        if (i < index) expect(s.printed, s.title).toBe(old);
        else expect(s.printed, s.title).toBeGreaterThan(old);
      });
    },
    BUILD_TIMEOUT_MS * 2,
  );
});
