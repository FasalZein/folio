// D103, D105, D107: a Markdown pipe table builds as the data table on pages.
// T1: the command is the test seam. These tests run `folio build` and
// `folio describe` as a subprocess on fixture sources and inspect only the
// PDF text and its measured boxes, stderr, stdout and the exit code.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { chromium } from "playwright";
import { extractText, getDocumentProxy } from "unpdf";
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
  "a pipe table in a region of another slide layout fails at its source line, and the reason names the table slide layout (D108)",
  () => {
    const source = fixtureSource("deck");
    const run = folio("build", source);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toBe(
      `folio: ${source}:${lineOf("deck", "| Pier |")}: component "data-table": a pipe table on a slide goes in the table region of the table slide layout: start its slide with ::slide{layout="data-table"} and put the table in its :::table block\n`,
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
      `folio: ${source}:${lineOf("deck-notes", "| Pier |")}: component "data-table": a pipe table on a slide goes in the table region of the table slide layout: start its slide with ::slide{layout="data-table"} and put the table in its :::table block\n`,
    );
  },
  BUILD_TIMEOUT_MS,
);

// D108: the table slide layout "data-table" (styles/gulf/DESIGN.md "Slide layouts for tables and pictures"): a title region and a table region.
describe("the table slide layout", () => {
  /** The design note's boxes, in stage pixels (D13): x, y, width, height. */
  const DESIGN_BOXES = { title: { x: 84, y: 66, width: 1752, height: 250 }, table: { x: 84, y: 340, width: 1752, height: 680 } };
  /** The slide grid (D13) and the 16:9 page of a deck in PDF points: 13.333 by 7.5 inches. */
  const STAGE_WIDTH = 1920;
  const PAGE_PT = { width: (40 / 3) * 72, height: 7.5 * 72 };
  /** A block the PowerPoint file cannot write natively yet is written as plain text with this notice (#100 makes the table native). */
  const PLAIN_TEXT_NOTICE = /^folio: .+:\d+: slide \d+: region "[a-z-]+": the PowerPoint file holds this [a-z-]+ as plain text$/;
  const CELLS = [
    ["Clinic", "Walk-ins, 2026", "Wait 2025, min", "Wait 2026, min", "Change, min"],
    ["North Bay", "6,412", "43", "22", "-21"],
    ["Harbour", "4,980", "31", "22", "-9"],
    ["Old Town", "3,875", "27", "20", "-7"],
    ["Riverside", "3,190", "25", "19", "-6"],
    ["Hillcrest", "2,764", "24", "19", "-5"],
    ["East Quay", "2,108", "20", "17", "-3"],
  ];

  // tsconfig has no DOM types: the globals used inside page.evaluate, as tests/tile-grid-pptx.test.ts does.
  type Rect = { left: number; top: number; width: number; height: number };
  type BrowserElement = { getBoundingClientRect(): Rect; querySelectorAll(selector: string): ArrayLike<BrowserElement>; dataset: { region?: string } };

  /** The box of each region of the first slide of the built HTML, in stage pixels, as Chrome lays it out. */
  async function regionBoxes(html: string): Promise<Record<string, { x: number; y: number; width: number; height: number }>> {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(`file://${html}`);
      return await page.$eval(
        "section.slide",
        (slide, stageWidth) => {
          const s = slide as unknown as BrowserElement;
          const frame = s.getBoundingClientRect();
          const scale = stageWidth / frame.width;
          return Object.fromEntries(
            Array.from(s.querySelectorAll("[data-region]")).map((el) => {
              const r = el.getBoundingClientRect();
              return [el.dataset.region ?? "", { x: (r.left - frame.left) * scale, y: (r.top - frame.top) * scale, width: r.width * scale, height: r.height * scale }];
            }),
          );
        },
        STAGE_WIDTH,
      );
    } finally {
      await browser.close();
    }
  }

  test(
    "a deck slide in the table slide layout builds a 16:9 PDF with every cell in reading order, its regions on the design note's boxes, and the table as plain text in the PowerPoint file",
    async () => {
      const source = fixtureSource("deck-table-slide");
      const run = folio("build", source);
      const notices = run.stderr.split("\n").filter((line) => line !== "");
      for (const line of notices) expect(line).toMatch(PLAIN_TEXT_NOTICE);
      expect(notices).toContain(`folio: ${source}:${lineOf("deck-table-slide", "| Clinic |")}: slide 1: region "table": the PowerPoint file holds this data-table as plain text`);
      expect(run.exitCode).toBe(0);
      const out = join(workDir, "deck-table-slide", "deck-table-slide");
      const pdf = await getDocumentProxy(new Uint8Array(readFileSync(join(out, "deck-table-slide.pdf"))));
      expect(pdf.numPages).toBe(1);
      const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = (await pdf.getPage(1)).view;
      expect(Math.abs(x1 - x0 - PAGE_PT.width)).toBeLessThan(1);
      expect(Math.abs(y1 - y0 - PAGE_PT.height)).toBeLessThan(1);
      const text = (await extractText(pdf, { mergePages: true })).text.replace(/\s+/g, " ");
      // Reading order: the label, the title, then the cells row by row, then the source line.
      const words = ["Waiting times", "Every clinic cut its walk-in wait by 3 to 21 minutes", ...CELLS.flat(), "Source: front-desk log, January to October 2026."];
      let from = 0;
      for (const word of words) {
        const at = text.indexOf(word, from);
        expect(at, word).toBeGreaterThanOrEqual(0);
        from = at + word.length;
      }
      const boxes = await regionBoxes(join(out, "deck-table-slide.html"));
      expect(Object.keys(boxes).sort()).toEqual(Object.keys(DESIGN_BOXES).sort());
      for (const [name, box] of Object.entries(DESIGN_BOXES)) {
        const found = boxes[name]!;
        for (const edge of ["x", "y", "width", "height"] as const) expect(Math.abs(found[edge] - box[edge]), `${name} ${edge}`).toBeLessThanOrEqual(1);
      }
      // Until #100, the PowerPoint file holds the table as plain text: one paragraph per row, the cells in order.
      const slide = strFromU8(unzipSync(new Uint8Array(readFileSync(join(out, "deck-table-slide.pptx"))))["ppt/slides/slide1.xml"]!);
      const paragraphs = [...slide.matchAll(/<a:p>([\s\S]*?)<\/a:p>/g)].map(([, p]) => [...p!.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(([, t]) => t).join(""));
      for (const row of CELLS) expect(paragraphs).toContain(row.join(" "));
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a table too tall for the table region fails the overflow check, naming the slide and the region (D106); nothing is written",
    () => {
      const source = fixtureSource("deck-table-too-tall");
      const run = folio("build", source);
      expect(run.exitCode).toBe(1);
      // The region clips the table; a table taller than the slide below its region passes the slide's edge first, and the check names the cell that does.
      const where = `component "data-table" at line ${lineOf("deck-table-too-tall", "| Clinic |")}, region "table" at line ${lineOf("deck-table-too-tall", ":::table")}`;
      expect(run.stderr).toMatch(new RegExp(`^folio: build check "overflow" failed: slide 1 at line ${lineOf("deck-table-too-tall", "::slide")}: table cell at line \\d+ \\(inside ${escape(where)}\\) (is clipped|passes the bottom edge of the slide) by \\d+\\.\\d mm$`, "m"));
      expect(existsSync(join(workDir, "deck-table-too-tall", "deck-table-too-tall"))).toBe(false);
    },
    BUILD_TIMEOUT_MS,
  );

  test("a table region holds one pipe table: a second table, and a region with none, each fail on their line", () => {
    const source = fixtureSource("deck-two-tables");
    const run = folio("build", source);
    expect(run.exitCode).toBe(1);
    const lines = readFileSync(join(fixtures, "deck-two-tables.md"), "utf8").split("\n");
    const second = lines.lastIndexOf("| Pier | Keeper |") + 1;
    const empty = lines.lastIndexOf(":::table") + 1;
    expect(run.stderr).toBe(
      [
        `folio: ${source}:${second}: slide 1: region "table" holds a second table: a table slide holds one; put the next table on its own table slide`,
        `folio: ${source}:${empty}: slide 2: region "table" holds no table: write one pipe table in it`,
        "",
      ].join("\n"),
    );
    expect(existsSync(join(workDir, "deck-two-tables", "deck-two-tables"))).toBe(false);
  });

  // T5: the look of the approved table slide (styles/gulf/DESIGN.md, D73).
  test("the table slide in Gulf equals its stored reference image", () => expectReferenceImages("data-table/deck-table-slide", "data-table-slide-gulf"), BUILD_TIMEOUT_MS);
});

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
