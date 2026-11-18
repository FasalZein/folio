// D103, D105, D107: a Markdown pipe table builds as the data table on pages.
// T1: the command is the test seam. These tests run `folio build` and
// `folio describe` as a subprocess on fixture sources and inspect only the
// PDF text and its measured boxes, stderr, stdout and the exit code.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getDocumentProxy } from "unpdf";
import { parse } from "yaml";
import { expectReferenceImages } from "./reference-image";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures", "data-table");
const DATA_FILE = "ledger.yaml";
const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load
/** How far two measured edges of one column may differ, in PDF points: the glyph boxes of the PDF text. */
const EDGE_TOLERANCE_PT = 0.5;

let workDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-data-table-"));
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

/** Copies a fixture and the data file into their own folder and returns the source copy's path. */
function fixtureSource(name: string): string {
  const dir = join(workDir, name);
  mkdirSync(dir, { recursive: true });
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

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

type TextBox = { text: string; left: number; right: number };

/** Every text item of the first page with its left and right edge, in the order the PDF holds them. */
async function pageBoxes(pdfPath: string): Promise<TextBox[]> {
  const pdf = await getDocumentProxy(new Uint8Array(readFileSync(pdfPath)));
  const { items } = await (await pdf.getPage(1)).getTextContent();
  return items.flatMap((item) => ("str" in item && item.str.trim() !== "" ? [{ text: item.str.trim(), left: item.transform[4] as number, right: (item.transform[4] as number) + item.width }] : []));
}

function boxOf(boxes: TextBox[], text: string): TextBox {
  const box = boxes.find((b) => b.text === text);
  if (box === undefined) throw new Error(`no text item "${text}" in: ${boxes.map((b) => b.text).join(" | ")}`);
  return box;
}

// The page-margin-top role of the gulf style: text above it is the running header, which repeats section titles.
const MARGIN_TOP_PT = (14 * 72) / 25.4;

/** The text items of each page below the top page margin, in the order the PDF holds them. */
async function bodyItems(pdf: Awaited<ReturnType<typeof getDocumentProxy>>): Promise<string[][]> {
  const pages: string[][] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const top = (page.view[3] ?? 0) - MARGIN_TOP_PT;
    const { items } = await page.getTextContent();
    pages.push(items.flatMap((item) => ("str" in item && item.str.trim() !== "" && item.transform[5] <= top ? [item.str.trim()] : [])));
  }
  return pages;
}

/** The spread of one edge over the cells of a column: 0 when they line up. */
function spread(values: number[]): number {
  return Math.max(...values) - Math.min(...values);
}

describe("a pipe table on a page", () => {
  test(
    "builds as the data table: every cell in reading order, numbers right, marked columns as marked, a data value in its cell",
    async () => {
      const source = fixtureSource("report");
      const run = folio("build", source);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const boxes = await pageBoxes(join(workDir, "report", "report", "report.pdf"));
      const oil = (parse(readFileSync(join(fixtures, DATA_FILE), "utf8"), { schema: "failsafe" }) as { oil: { south: string } }).oil.south;
      const cells = [
        ["Pier", "Lamps lit", "Keeper", "Oil used"],
        ["North Pier", "14", "Ada", "litres"],
        ["South Mole", "1,250", "Grace", oil],
        ["West Quay", "-3.5", "Hedy", "none"],
      ];
      // Reading order: row by row, left to right.
      const order = cells.flat().map((text) => boxes.indexOf(boxOf(boxes, text)));
      expect(order).toEqual([...order].sort((a, b) => a - b));
      const column = (i: number) => cells.map((row) => boxOf(boxes, row[i]!));
      // D105: an unmarked text column aligns left; an unmarked column of numbers aligns right.
      expect(spread(column(0).map((b) => b.left))).toBeLessThan(EDGE_TOLERANCE_PT);
      expect(spread(column(1).map((b) => b.right))).toBeLessThan(EDGE_TOLERANCE_PT);
      expect(spread(column(1).map((b) => b.left))).toBeGreaterThan(EDGE_TOLERANCE_PT);
      // The :---: column centres its cells; the ---: column aligns right.
      expect(spread(column(2).map((b) => (b.left + b.right) / 2))).toBeLessThan(EDGE_TOLERANCE_PT);
      expect(spread(column(2).map((b) => b.left))).toBeGreaterThan(EDGE_TOLERANCE_PT);
      expect(spread(column(3).map((b) => b.right))).toBeLessThan(EDGE_TOLERANCE_PT);
      expect(spread(column(3).map((b) => b.left))).toBeGreaterThan(EDGE_TOLERANCE_PT);
      // D103: only the GitHub table form is on: strikethrough, a task list and an autolink stay plain text.
      const text = boxes.map((b) => b.text).join(" ");
      expect(text).toContain("~~old lamp~~");
      expect(text).toContain("www.harbour.example");
      expect(text).toContain("[ ] trim the wick");
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a cell with a sign or a unit counts as a number: its column aligns right and the cell keeps to one line; a text column stays left and a marker wins (D130)",
    async () => {
      const source = fixtureSource("gulf-units");
      const run = folio("build", source);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const boxes = await pageBoxes(join(workDir, "gulf-units", "gulf-units", "gulf-units.pdf"));
      // Each cell is one text item: a wrapped cell would break into one item per line.
      const column = (cells: string[]) => cells.map((text) => boxOf(boxes, text));
      const rightAligned = [
        ["31%", "8.5%", "100%"],
        ["+4.2", "-21", "+0.75"],
        ["$1,200", "€3.5m", "$950"],
        ["21 min", "9 min", "105 min"],
      ];
      for (const cells of rightAligned) {
        expect(spread(column(cells).map((b) => b.right))).toBeLessThan(EDGE_TOLERANCE_PT);
        expect(spread(column(cells).map((b) => b.left))).toBeGreaterThan(EDGE_TOLERANCE_PT);
      }
      const clinics = column(["Riverside", "Harbour", "Hillcrest"]);
      expect(spread(clinics.map((b) => b.left))).toBeLessThan(EDGE_TOLERANCE_PT);
      expect(spread(clinics.map((b) => b.right))).toBeGreaterThan(EDGE_TOLERANCE_PT);
      // D105: the :--- marker keeps a column of percentages left.
      const target = column(["7%", "12%", "40%"]);
      expect(spread(target.map((b) => b.left))).toBeLessThan(EDGE_TOLERANCE_PT);
      expect(spread(target.map((b) => b.right))).toBeGreaterThan(EDGE_TOLERANCE_PT);
      // Owner, 18 Nov 2026: a date is text, not a number with a unit, so its unmarked column stays left.
      // A text cell may wrap, so each date is measured by its first line: the whole date or its day.
      const opened = ["1 April", "23 May", "2 June"].map((date) => boxes.find((b) => b.text === date) ?? boxOf(boxes, date.split(" ")[0]!));
      expect(spread(opened.map((b) => b.left))).toBeLessThan(EDGE_TOLERANCE_PT);
      expect(spread(opened.map((b) => b.right))).toBeGreaterThan(EDGE_TOLERANCE_PT);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a report breaks a 60-row table between rows, never inside one; each page's part starts with the header row; contents numbers stay right (D106, D9)",
    async () => {
      const source = fixtureSource("long-report");
      const run = folio("build", source);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const pdf = await getDocumentProxy(new Uint8Array(readFileSync(join(workDir, "long-report", "long-report", "long-report.pdf"))));
      const pages = await bodyItems(pdf);
      const pagesOfRow = new Map<string, Set<number>>();
      let tablePages = 0;
      pages.forEach((items, i) => {
        const first = items.findIndex((item) => /\b(?:ID\d+|r\d+w\d+)\b/.test(item));
        if (first < 0) return;
        tablePages += 1;
        // The header row comes just before the first row of the table on this page.
        expect(items.slice(first - 2, first), `page ${i + 1}`).toEqual(["Lamp", "Log"]);
        for (const m of items.join(" ").matchAll(/\b(?:ID(\d+)|r(\d+)w\d+)\b/g)) {
          const row = m[1] ?? m[2]!;
          pagesOfRow.set(row, (pagesOfRow.get(row) ?? new Set()).add(i + 1));
        }
      });
      // The fixture needs more than one page, or it proves nothing about breaks.
      expect(tablePages).toBeGreaterThan(1);
      expect(pagesOfRow.size).toBe(60);
      const split = [...pagesOfRow].filter(([, at]) => at.size > 1).map(([row]) => row);
      expect(split).toEqual([]);
      // D9: each contents entry prints the page where its heading is found. The entry comes first, the heading second.
      const text = pages.map((items) => items.join(" "));
      const titles = [...readFileSync(source, "utf8").matchAll(/^## (.+)$/gm)].map((m) => m[1]!);
      const found = titles.map((title) => {
        const at = text.flatMap((page, i) => [...page.matchAll(new RegExp(`${escape(title)}(?: (\\d+))?`, "g"))].map((m) => ({ page: i + 1, printed: m[1] })));
        expect(at.length, title).toBe(2);
        return { title, printed: Number(at[0]!.printed), heading: at[1]!.page };
      });
      for (const { title, printed, heading } of found) expect(printed, title).toBe(heading);
      // The table pushes the sections after it onto later pages, so a number that ignores it cannot pass.
      expect(found.at(-1)!.heading).toBeGreaterThan(tablePages);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a missing data key in a cell fails at its line, as elsewhere (D20)",
    () => {
      const source = fixtureSource("missing-key");
      const run = folio("build", source);
      expect(run.exitCode).toBe(1);
      expect(run.stderr).toBe(`folio: ${source}:${lineOf("missing-key", ":data[oil.east]")}: data key "oil.east": not found in data file ledger.yaml\n`);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a cell that holds a link fails at its line: a cell holds plain text, bold, italic and :data[key] only (D105)",
    () => {
      const source = fixtureSource("cell-link");
      const run = folio("build", source);
      expect(run.exitCode).toBe(1);
      expect(run.stderr).toBe(`folio: ${source}:${lineOf("cell-link", "[the log]")}: data table: a cell holds a link; a cell holds plain text, bold, italic and :data[key] only\n`);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a one-pager whose table runs off the page fails the overflow check and names the cell text (#60)",
    () => {
      const source = fixtureSource("one-pager-wide");
      const run = folio("build", source);
      expect(run.exitCode).toBe(1);
      const line = lineOf("one-pager-wide", "Wickchecked");
      expect(run.stderr).toMatch(new RegExp(`^folio: build check "overflow" failed: ${escape(source)}:${line}: table cell: text "Wickchecked\\w+" runs [\\d.]+ mm past the right margin`, "m"));
    },
    BUILD_TIMEOUT_MS,
  );

  for (const name of ["report-many-columns", "one-pager-many-columns"]) {
    test(
      `a table with too many columns for the column fails once, at its source line, with how far it runs past the margin (D106): ${name}`,
      () => {
        const source = fixtureSource(name);
        const run = folio("build", source);
        expect(run.exitCode).toBe(1);
        // Fourteen columns: the cells of the last columns pass the margin; the line names the furthest one and counts the rest.
        const line = lineOf(name, "| Lantern0 |");
        const table = run.stderr.split("\n").filter((l) => l.includes("table cell: text"));
        expect(table).toHaveLength(1);
        expect(table[0]).toMatch(new RegExp(`^folio: build check "overflow" failed: ${escape(source)}:${line}: table cell: text "Lantern13" runs [1-9][\\d.]* mm past the right margin \\(and \\d+ more cells\\): the table is wider than its column; give it fewer columns or shorter cell texts$`));
      },
      BUILD_TIMEOUT_MS,
    );
  }
});

test(
  "a pipe table in a deck fails at its source line with its own reason (D108)",
  () => {
    const source = fixtureSource("deck");
    const run = folio("build", source);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toBe(
      `folio: ${source}:${lineOf("deck", "| Pier |")}: component "data-table": a pipe table on a slide needs the table slide layout, which folio does not have yet; put the table in a report, summary, technical spec, one-pager or case study\n`,
    );
  },
  BUILD_TIMEOUT_MS,
);

test(
  "a pipe table in a deck's speaker notes fails at its source line with the same reason, not dropped (D108)",
  () => {
    const source = fixtureSource("deck-notes");
    const run = folio("build", source);
    expect(run.exitCode).toBe(1);
    // The table's own reason; its cells are not read, so its missing data key adds no line.
    expect(run.stderr).toBe(
      `folio: ${source}:${lineOf("deck-notes", "| Pier |")}: component "data-table": a pipe table on a slide needs the table slide layout, which folio does not have yet; put the table in a report, summary, technical spec, one-pager or case study\n`,
    );
  },
  BUILD_TIMEOUT_MS,
);

// #98, styles/gulf/DESIGN.md "Data table": the Gulf look, open rules (D14, D26). T5: reference images.
describe("the data table look", () => {
  const STYLES = join(import.meta.dir, "fixtures", "styles");

  test("a short table in Gulf equals its stored reference image", () => expectReferenceImages("data-table/gulf-short", "data-table-short-gulf"), BUILD_TIMEOUT_MS);

  test(
    "a table that breaks across pages in Gulf equals its stored reference images, header row on both pages",
    () => expectReferenceImages("data-table/gulf-across-pages", "data-table-across-pages-gulf"),
    BUILD_TIMEOUT_MS,
  );

  test(
    "two styles that differ only in the data table variant print the same text and draw different page images (D26)",
    async () => {
      const builds = ["open-rules", "white-card"].map((variant) => {
        const dir = join(workDir, `variant-${variant}`);
        mkdirSync(dir, { recursive: true });
        const source = join(dir, "gulf-short.md");
        copyFileSync(join(fixtures, "gulf-short.md"), source);
        const run = folio("build", source, "--style", join(STYLES, `gulf-${variant}`));
        expect(run.stderr).toBe("");
        expect(run.exitCode).toBe(0);
        return join(dir, "gulf-short");
      });
      const [open, card] = builds as [string, string];
      const texts = await Promise.all(builds.map(async (out) => (await pageBoxes(join(out, "gulf-short.pdf"))).map((b) => b.text)));
      expect(texts[1]).toEqual(texts[0]!);
      const pages = (out: string) => readdirSync(out).filter((name) => name.endsWith(".png")).sort();
      expect(pages(card)).toEqual(pages(open));
      expect(pages(open).length).toBeGreaterThan(0);
      for (const page of pages(open)) expect(readFileSync(join(card, page)).equals(readFileSync(join(open, page)))).toBe(false);
    },
    BUILD_TIMEOUT_MS * 2,
  );

  test("a style file that names no data table variant fails with the component and the style file (D26)", () => {
    const dir = join(workDir, "styles", "no-data-table-variant");
    mkdirSync(dir, { recursive: true });
    const style = JSON.parse(readFileSync(join(STYLES, "gulf-open-rules", "style.json"), "utf8")) as { fonts: { file: string }[]; variants: Record<string, string> };
    style.fonts = style.fonts.map((font) => ({ ...font, file: join(STYLES, "gulf-open-rules", font.file) }));
    delete style.variants["data-table"];
    writeFileSync(join(dir, "style.json"), JSON.stringify(style, null, 2));
    const source = fixtureSource("gulf-short");
    const run = folio("build", source, "--style", dir);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`style file ${join(dir, "style.json")}: variants: no variant for component "data-table" (allowed: open-rules, white-card)`);
    expect(existsSync(join(workDir, "gulf-short", "gulf-short"))).toBe(false);
  });
});

test("folio describe lists the data table with its form and one example", () => {
  const all = folio("describe");
  expect(all.exitCode).toBe(0);
  expect(all.stdout).toContain("\ndata-table (pipe-table): A table of data");
  const one = folio("describe", "data-table");
  expect(one.exitCode).toBe(0);
  expect(one.stdout).toContain("\nform: pipe table: a Markdown pipe table; the first row is the header row");
  expect(one.stdout).toContain("\nvariants: open-rules, white-card\n");
  expect(one.stdout).toMatch(/\nexample:\n\| Harbour \| Lamps lit \| Keeper \|\n\| --- \| --- \| :---: \|\n/);
});
