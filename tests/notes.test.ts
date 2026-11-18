// Ticket #22 (D63, D17, D14): notes are endnotes. A source writes a note in
// the Markdown footnote form; the build numbers the markers in citation order,
// links each marker to its note and prints the notes in one list after the
// last body text. A marker with no note, a note that nothing cites, and a note
// in a document with fixed pages each fail the build on their source line.
// Ticket #111 (D125): the endnote marker has two variants, number and chip.
// The same fixture is built in Gulf (number) and in a Gulf copy that differs
// only in the variant (chip); every endnote test runs on both builds.
// T1: `folio build` runs as a subprocess; the test reads only the PDF, the
// page images and stderr.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getDocumentProxy } from "unpdf";
import { decodePng, expectReferenceImages } from "./reference-image";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures", "notes");
// Gulf with the chip endnote marker; the rest of the style file is Gulf's.
const CHIP_STYLE = join(import.meta.dir, "fixtures", "styles", "gulf-chip");
// The chip fill: the accent-tint role of Gulf (styles/gulf/DESIGN.md).
const CHIP_FILL = "#dde4e6";

const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load
// Acceptance criterion 1 asks for at least this many notes.
const MIN_NOTES = 3;
// The page-margin-top and page-margin-bottom roles of the gulf style, the style
// the fixtures name. Text outside them is page furniture, not body text.
const MARGIN_TOP_PT = (14 * 72) / 25.4;
const MARGIN_BOTTOM_PT = (16 * 72) / 25.4;
// The heading above the notes list, as the ticket fixes it.
const NOTES_HEADING = "Notes";

let workDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-notes-"));
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

function folio(...args: string[]) {
  const run = Bun.spawnSync(["bun", cli, ...args], { stdout: "pipe", stderr: "pipe" });
  return { exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
}

/** Copies a fixture into the work folder (under another name if given), so that the outputs land there. */
function copyFixture(name: string, as = name): string {
  const path = join(workDir, `${as}.md`);
  copyFileSync(join(fixtures, `${name}.md`), path);
  return path;
}

/** The fixture source without its fenced blocks: a marker in a data body is plain text. */
function proseOf(source: string): string {
  return source.replace(/^\`\`\`[\s\S]*?^\`\`\`$/gm, "");
}

/** The notes of a source in citation order: each cited label once, with its note text (paragraphs joined by a space). */
function expectedNotes(source: string): { label: string; text: string }[] {
  const prose = proseOf(source);
  const texts = new Map<string, string>();
  for (const m of prose.matchAll(/^\[\^([^\]]+)\]: (.+)\n((?:\n? {4}.+\n)*)/gm)) {
    const more = (m[3] ?? "").split("\n").map((l) => l.trim()).filter((l) => l !== "");
    texts.set(m[1] ?? "", [m[2] ?? "", ...more].join(" "));
  }
  const order: string[] = [];
  for (const m of prose.matchAll(/\[\^([^\]]+)\](?!:)/g)) if (!order.includes(m[1] ?? "")) order.push(m[1] ?? "");
  return order.map((label) => ({ label, text: texts.get(label) ?? "" }));
}

type Pdf = Awaited<ReturnType<typeof getDocumentProxy>>;
type TextItem = { str: string; x: number; y: number; width: number; hasEOL: boolean };

/** The body text items of a page: those between the top and bottom page margins. */
async function bodyItems(pdf: Pdf, n: number): Promise<TextItem[]> {
  const page = await pdf.getPage(n);
  const top = (page.view[3] ?? 0) - MARGIN_TOP_PT;
  const { items } = await page.getTextContent();
  return items.flatMap((item) =>
    "str" in item && item.transform[5] <= top && item.transform[5] >= MARGIN_BOTTOM_PT ? [{ str: item.str, x: item.transform[4], y: item.transform[5], width: item.width, hasEOL: item.hasEOL }] : [],
  );
}

/** The body text of the whole document, page after page. */
async function bodyText(pdf: Pdf): Promise<string> {
  const pages: string[] = [];
  for (let n = 1; n <= pdf.numPages; n++) pages.push((await bodyItems(pdf, n)).map((i) => i.str + (i.hasEOL ? "\n" : "")).join(""));
  return pages.join("\n");
}

/** The text with every run of white space made one space. */
const squash = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * The two variants (D125). entry is how a note starts in the PDF text: the
 * number variant's list marker prints a full stop after the number; the chip
 * prints the number alone.
 */
const VARIANTS = [
  { variant: "number", name: "review", args: [] as string[], entry: (n: number, note: string) => `${n}. ${note}` },
  { variant: "chip", name: "review-chip", args: ["--style", CHIP_STYLE], entry: (n: number, note: string) => `${n} ${note}` },
] as const;

type Variant = (typeof VARIANTS)[number]["variant"];

describe("endnotes", () => {
  const source = readFileSync(join(fixtures, "review.md"), "utf8");
  const notes = expectedNotes(source);
  const pdfs = new Map<Variant, Pdf>();
  const pages = new Map<Variant, string[]>();

  beforeAll(async () => {
    for (const { variant, name, args } of VARIANTS) {
      const run = folio("build", copyFixture("review", name), ...args);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      pdfs.set(variant, await getDocumentProxy(new Uint8Array(readFileSync(join(workDir, name, `${name}.pdf`)))));
      pages.set(variant, readdirSync(join(workDir, name)).filter((f) => f.endsWith(".png")).sort().map((f) => join(workDir, name, f)));
    }
  }, BUILD_TIMEOUT_MS * VARIANTS.length);

  test("the fixture cites at least three notes, one of them twice", () => {
    expect(notes.length).toBeGreaterThanOrEqual(MIN_NOTES);
    expect(notes.every((n) => n.text !== "")).toBe(true);
    const citations = [...proseOf(source).matchAll(/\[\^([^\]]+)\](?!:)/g)].length;
    expect(citations).toBeGreaterThan(notes.length);
  });

  for (const { variant, entry: entryOf } of VARIANTS) {
    test(`${variant} variant: the notes print in citation order after the last body text, under the heading`, async () => {
      const text = squash(await bodyText(pdfs.get(variant)!));
      const heading = text.lastIndexOf(` ${NOTES_HEADING} `);
      expect(heading).toBeGreaterThan(0);
      // The last body paragraph of the fixture comes before the notes heading.
      const lastParagraph = proseOf(source).split(/\n\n+/).filter((p) => p.trim() !== "" && !p.startsWith("[^") && !p.startsWith("    ")).at(-1) ?? "";
      expect(text.indexOf(squash(lastParagraph))).toBeLessThan(heading);
      const notesText = text.slice(heading);
      let from = 0;
      notes.forEach(({ text: note }, i) => {
        const entry = entryOf(i + 1, squash(note));
        const at = notesText.indexOf(entry, from);
        expect(at, `note ${i + 1} "${entry}" after note ${i}`).toBeGreaterThan(from - 1);
        from = at + entry.length;
      });
    });

    test(`${variant} variant: each marker shows its number and links to the page of its note`, async () => {
      const pdf = pdfs.get(variant)!;
      const pageOfText = async (needle: string) => {
        for (let n = 1; n <= pdf.numPages; n++) if (squash((await bodyItems(pdf, n)).map((i) => i.str).join(" ")).includes(squash(needle))) return n;
        return 0;
      };
      const markers: { number: string; target: number; page: number }[] = [];
      for (let n = 1; n <= pdf.numPages; n++) {
        const page = await pdf.getPage(n);
        const items = await bodyItems(pdf, n);
        for (const link of await page.getAnnotations()) {
          if (link.subtype !== "Link" || link.dest === undefined || link.dest === null) continue;
          const [x1, y1, x2, y2] = link.rect as number[];
        // A text item is under the link when its middle is: the full stop just after a chip starts at the chip's edge.
          const under = items.filter((i) => i.x + i.width / 2 >= (x1 ?? 0) && i.x + i.width / 2 <= (x2 ?? 0) && i.y >= (y1 ?? 0) - 1 && i.y <= (y2 ?? 0)).map((i) => i.str).join("").trim();
          const dest = typeof link.dest === "string" ? await pdf.getDestination(link.dest) : link.dest;
          const ref = dest?.[0];
          const target = ref === undefined ? 0 : (await pdf.getPageIndex(ref as Parameters<typeof pdf.getPageIndex>[0])) + 1;
          markers.push({ number: under, target, page: n });
        }
      }
      // One link per citation, in the order of citation, each showing its note's number.
      const cited = [...proseOf(source).matchAll(/\[\^([^\]]+)\](?!:)/g)].map((m) => String(notes.findIndex((n) => n.label === m[1]) + 1));
      expect(markers.map((m) => m.number)).toEqual(cited);
      for (const marker of markers) {
        const note = notes[Number(marker.number) - 1]!;
        expect(marker.target, `marker ${marker.number} on page ${marker.page}`).toBe(await pageOfText(note.text.split(" ").slice(0, 6).join(" ")));
      }
    });
  }

  // The PDF reader adds a space where it sees a gap, such as around a chip,
  // so the texts are compared without white space.
  test("both variants print the same text; only the full stop after each list number differs", async () => {
    const characters = (text: string) => text.replace(/\s+/g, "");
    let expected = squash(await bodyText(pdfs.get("number")!));
    notes.forEach(({ text }, i) => (expected = expected.replace(`${i + 1}. ${squash(text)}`, `${i + 1} ${squash(text)}`)));
    expect(characters(await bodyText(pdfs.get("chip")!))).toBe(characters(expected));
  });

  test("the chip variant fills the markers and the note numbers with accent-tint; the number variant shows no chip", () => {
    const fillPixels = (variant: Variant) =>
      pages.get(variant)!.reduce((sum, page) => {
        const image = decodePng(page);
        let count = 0;
        for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) if (image.rgb(x, y) === CHIP_FILL) count++;
        return sum + count;
      }, 0);
    expect(fillPixels("number")).toBe(0);
    expect(fillPixels("chip")).toBeGreaterThan(0);
  });

  test(
    "the page images match the stored reference images of each variant",
    () => {
      expectReferenceImages("notes/review", "notes-review-gulf");
      expectReferenceImages("notes/review", "notes-review-chip-gulf", { style: CHIP_STYLE });
    },
    BUILD_TIMEOUT_MS * VARIANTS.length,
  );
});

describe("note checks", () => {
  /** The line (1-based) of the first line of a fixture that holds the text. */
  const lineOf = (name: string, text: string) => readFileSync(join(fixtures, `${name}.md`), "utf8").split("\n").findIndex((l) => l.includes(text)) + 1;

  test("a marker with no note fails the build with file and line", () => {
    const path = copyFixture("missing-note");
    const run = folio("build", path);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toBe(`folio: ${path}:${lineOf("missing-note", "[^ghost]")}: note marker [^ghost] has no note: write the note on its own line as [^ghost]: and the note text\n`);
  });

  test("a note that nothing cites fails the build with file and line", () => {
    const path = copyFixture("uncited-note");
    const run = folio("build", path);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toBe(`folio: ${path}:${lineOf("uncited-note", "[^spare]:")}: note [^spare] is not cited: cite it with [^spare] in the text, or remove it\n`);
  });

  test("a note in a one-pager or a deck fails: notes are for flow documents", () => {
    for (const [name, type] of [["one-pager-note", "one-pager"], ["deck-note", "deck"]] as const) {
      const path = copyFixture(name);
      const run = folio("build", path);
      expect(run.exitCode).toBe(1);
      expect(run.stderr).toStartWith(`folio: ${path}:${lineOf(name, "[^lit]")}: note [^lit]: notes are for flow documents such as a report; a ${type} takes no notes\n`);
    }
  });
});
