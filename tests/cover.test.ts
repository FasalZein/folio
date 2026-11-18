// Ticket #31 (D18, D22, D23, D24, D77, D78): a report opens with a cover, a
// fixed full page in the panel variant, with an optional row of tiles. T1:
// these tests run `folio build` on the fixtures in tests/fixtures/cover and
// read only the outputs.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getDocumentProxy } from "unpdf";
import { decodePng, expectReferenceImages } from "./reference-image";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures", "cover");
const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load
// src/page-images.ts draws page images at 150 dots per inch; a report page is A4 portrait.
const PX_PER_MM = 150 / 25.4;
const A4_MM = { width: 210, height: 297 };
const gulfRoles = (JSON.parse(readFileSync(join(import.meta.dir, "..", "styles", "gulf", "style.json"), "utf8")) as { roles: Record<string, string> }).roles;

// The text of the approved cover page, as tests/fixtures/cover/report.md writes it.
const TITLE = "Shorter waits at every clinic, with more visits seen";
const LABEL = "Annual review 2026";
const META = "Network board report · November 2026";
const TILES = ["Visits", "48,200", "in 2026, up 12%", "Median wait", "19 min", "down from 27 min", "Clinics", "6", "two opened this year"];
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

/** Copies a fixture (and the data file beside it, if any) into its own work folder; returns the source path. */
function fixtureSource(name: string): string {
  const dir = join(workDir, name);
  mkdirSync(dir, { recursive: true });
  const source = join(dir, `${name}.md`);
  copyFileSync(join(fixtures, `${name}.md`), source);
  const data = join(fixtures, `${name}.yaml`);
  if (existsSync(data)) copyFileSync(data, join(dir, `${name}.yaml`));
  return source;
}

/** The 1-based line of the fixture that holds the marker text. */
function lineOf(name: string, marker: string): number {
  return readFileSync(join(fixtures, `${name}.md`), "utf8").split("\n").findIndex((line) => line.includes(marker)) + 1;
}

// The PDF reader may split words and spaces in its own places, so texts are compared without whitespace.
const letters = (text: string) => text.replace(/\s+/g, "");

/** Builds a fixture, expects success, and returns the whole text of each page (margins included) and the bookmark titles. */
async function built(name: string): Promise<{ pages: string[]; bookmarks: string[] }> {
  const run = folio("build", fixtureSource(name));
  expect(run.stderr).toBe("");
  expect(run.exitCode).toBe(0);
  const pdf = await getDocumentProxy(new Uint8Array(readFileSync(join(workDir, name, name, `${name}.pdf`))));
  try {
    const pages: string[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const { items } = await (await pdf.getPage(n)).getTextContent();
      pages.push(items.map((item) => ("str" in item ? item.str + (item.hasEOL ? " " : "") : "")).join(""));
    }
    const outline = ((await pdf.getOutline()) ?? []) as { title: string; items: { title: string }[] }[];
    return { pages, bookmarks: outline.flatMap((item) => [item.title, ...item.items.map((child) => child.title)]) };
  } finally {
    await pdf.loadingTask.destroy();
  }
}

describe("cover with its own label, meta line and tiles", () => {
  let pages: string[] = [];
  let bookmarks: string[] = [];

  beforeAll(async () => {
    ({ pages, bookmarks } = await built("report"));
  }, BUILD_TIMEOUT_MS);

  test("page 1 holds the label, the whole title, the meta line and the tiles, and nothing else; the body starts on page 2", () => {
    expect(pages.length).toBeGreaterThanOrEqual(3);
    // Nothing else: no running header, footer or page number on the cover.
    expect(letters(pages[0]!)).toBe(letters([LABEL, TITLE, META, ...TILES].join(" ")));
    expect(letters(pages[1]!)).toContain(letters(FIRST_BODY_TEXT));
  });

  test("the page furniture and the bookmark show the whole title once, without the mark", () => {
    // Page 2 carries the furniture: the title in the footer, and a page number that counts the cover.
    expect(pages[1]).toContain(TITLE);
    expect(pages[1]).not.toContain(":mark");
    expect(pages[1]).toMatch(new RegExp(`2\\s*/\\s*${pages.length}`));
    expect(bookmarks.filter((title) => title === TITLE)).toHaveLength(1);
  });

  test("the contents page numbers equal the real pages with the cover in place", () => {
    for (const heading of ["Front desk questions", "Evening slots"]) {
      const entry = new RegExp(`${heading}\\s*(\\d+)`).exec(pages[1]!);
      expect(entry).not.toBeNull();
      // The section starts on the first page where its heading is followed by body text.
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
  "with no label, meta line or items, the cover shows the confidentiality mark, date · status · version and the full panel",
  async () => {
    const { pages } = await built("defaults");
    expect(letters(pages[0]!)).toBe(letters(`Internal ${TITLE} November 2026 · Final · 1.2`));
    // D78, the full panel: on the page image the panel colour reaches every
    // side of the page area, the page minus its margins (#62).
    const out = join(workDir, "defaults", "defaults");
    const first = readdirSync(out).filter((file) => file.endsWith(".png")).sort()[0]!;
    const image = decodePng(join(out, first));
    const panel = gulfRoles.panel!.toLowerCase();
    const box = { left: image.width, top: image.height, right: -1, bottom: -1 };
    for (let y = 0; y < image.height; y++) {
      for (let x = 0; x < image.width; x++) {
        if (image.rgb(x, y) !== panel) continue;
        box.left = Math.min(box.left, x);
        box.right = Math.max(box.right, x + 1);
        box.top = Math.min(box.top, y);
        box.bottom = Math.max(box.bottom, y + 1);
      }
    }
    const mm = (role: string) => Number(/^([\d.]+)mm$/.exec(gulfRoles[role]!)![1]);
    const area = {
      left: Math.round(mm("page-margin-left") * PX_PER_MM),
      top: Math.round(mm("page-margin-top") * PX_PER_MM),
      right: Math.round((A4_MM.width - mm("page-margin-right")) * PX_PER_MM),
      bottom: Math.round((A4_MM.height - mm("page-margin-bottom")) * PX_PER_MM),
    };
    // Each edge to within one pixel: a box edge that falls inside a pixel blends it with the paper.
    const off = (side: keyof typeof area) => (Math.abs(box[side] - area[side]) <= 1 ? 0 : box[side] - area[side]);
    expect({ left: off("left"), top: off("top"), right: off("right"), bottom: off("bottom") }).toEqual({ left: 0, top: 0, right: 0, bottom: 0 });
  },
  BUILD_TIMEOUT_MS,
);

test(
  "a tile value can come from the data file",
  async () => {
    const { pages } = await built("data");
    expect(letters(pages[0]!)).toContain(letters("Visits 48,200"));
  },
  BUILD_TIMEOUT_MS,
);

test(
  "worst-case tiles (a long label, a long caption, a missing caption) fit and match their stored reference images",
  () => {
    expectReferenceImages("cover/worst-tiles", "cover-worst-tiles");
  },
  BUILD_TIMEOUT_MS,
);

test(
  "a title too long for the cover with tiles fails the overflow check with the line of the title and the amount",
  () => {
    const run = folio("build", fixtureSource("long-title"));
    expect(run.exitCode).not.toBe(0);
    const cover = lineOf("long-title", "```cover");
    expect(run.stderr).toMatch(new RegExp(`build check "overflow" failed: cover page 1 at line ${cover}: heading at line ${lineOf("long-title", "title:")} \\(inside component "cover" at line ${cover}\\) passes the bottom margin by \\d+\\.\\d mm`));
  },
  BUILD_TIMEOUT_MS,
);

/** Builds a fixture that must fail; returns its source path and stderr. */
function failed(name: string): { source: string; stderr: string } {
  const source = fixtureSource(name);
  const run = folio("build", source);
  expect(run.exitCode).not.toBe(0);
  return { source, stderr: run.stderr };
}

test("a link or raw HTML in the front matter title fails at the title line, as in the body", () => {
  const link = failed("title-link");
  expect(link.stderr).toContain(`${link.source}:${lineOf("title-link", "title:")}: link address "javascript:alert(1)"`);
  const html = failed("title-html");
  expect(html.stderr).toContain(`${html.source}:${lineOf("title-html", "title:")}: raw HTML`);
});

test(
  "a title prints as written: Markdown punctuation stays, and only its mark is read",
  async () => {
    const { pages, bookmarks } = await built("title-punctuation");
    const title = "Plan *draft* _v2_ `beta` for Issue #";
    expect(letters(pages[0]!)).toBe(letters(`Internal ${title} November 2026 · Final · 1.2`));
    expect(pages[1]).toContain(title);
    expect(bookmarks).toContain(title);
  },
  BUILD_TIMEOUT_MS,
);

test(
  "a title with line breaks prints whole, once, on the cover, in the footer and in the bookmark",
  async () => {
    const { pages, bookmarks } = await built("multiline-title");
    expect(letters(pages[0]!)).toBe(letters(`Internal ${TITLE} November 2026 · Final · 1.2`));
    expect(pages[1]).toContain(TITLE);
    expect(bookmarks.filter((title) => title === TITLE)).toHaveLength(1);
  },
  BUILD_TIMEOUT_MS,
);

test(
  "a tab in the title folds into one space, as a line break does, on the cover, in the footer and in the bookmark",
  async () => {
    const { pages, bookmarks } = await built("title-tab");
    expect(letters(pages[0]!)).toBe(letters(`Internal ${TITLE} November 2026 · Final · 1.2`));
    expect(pages[1]).toContain(TITLE);
    expect(bookmarks.filter((title) => title === TITLE)).toHaveLength(1);
  },
  BUILD_TIMEOUT_MS,
);

test(
  "a data key in the title is read as written, punctuation and all",
  async () => {
    const { pages, bookmarks } = await built("title-data-key");
    expect(letters(pages[0]!)).toBe(letters("Internal Visits 48,200 November 2026 · Final · 1.2"));
    expect(bookmarks).toContain("Visits 48,200");
  },
  BUILD_TIMEOUT_MS,
);

test(
  "front matter values print as written: HTML and link syntax in them is text, not a source problem",
  async () => {
    const { pages } = await built("values-as-written");
    expect(letters(pages[0]!)).toBe(letters("Internal <restricted> Shorter waits November 2026 · Draft [v2](notes) · 1.2"));
    expect(pages[1]).toContain("Internal <restricted>");
  },
  BUILD_TIMEOUT_MS,
);

test("a cover with more than three tiles fails with the file, the line and the reason", () => {
  const { source, stderr } = failed("four-tiles");
  expect(stderr).toContain(`${source}:${lineOf("four-tiles", "```cover")}: component "cover", field "items": 4 items; a cover has a row of at most 3 tiles`);
});

test("a cover in a deck or a one-pager fails first with one reason: a cover is for flow documents", () => {
  for (const name of ["deck", "one-pager"]) {
    const { source, stderr } = failed(name);
    expect(stderr.trim()).toBe(`folio: ${source}:${lineOf(name, "```cover")}: component "cover": a cover is for flow documents such as a report; a ${name} takes no cover`);
  }
});

test("a mark or a label in a front matter value or a cover field fails with the file, the line and the reason", () => {
  const values = failed("marks-in-values");
  expect(values.stderr).toContain(`${values.source}:${lineOf("marks-in-values", "status:")}: label \`:label[Final]\``);
  expect(values.stderr).toContain(`${values.source}:${lineOf("marks-in-values", "confidentiality:")}: mark \`:mark[Internal]\`: a mark is allowed only in a heading or a slide title`);
  // The reason quotes the value as written: "1.2", with no backslash (#62).
  expect(values.stderr).toContain(`${values.source}:${lineOf("marks-in-values", "version:")}: mark \`:mark[1.2]\`: a mark is allowed only in a heading or a slide title`);
  const fields = failed("marks-in-fields");
  const cover = lineOf("marks-in-fields", "```cover");
  expect(fields.stderr).toContain(`${fields.source}:${cover}: mark \`:mark[Annual]\`: a mark is allowed only in a heading or a slide title`);
  expect(fields.stderr).toContain(`${fields.source}:${cover}: label \`:label[Board]\``);
});

test("a cover that is not the first block of the body fails with the file, the line and the reason", () => {
  const source = fixtureSource("misplaced");
  const run = folio("build", source);
  expect(run.exitCode).not.toBe(0);
  expect(run.stderr).toContain(`${source}:${lineOf("misplaced", "```cover")}: component "cover": a cover must be the first block of the body`);
});
