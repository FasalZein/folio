// Ticket #29 (D15, D16, D26, D45, D70): the label above a title and the
// marked part of a title. T1: `folio build` and `folio describe` run as
// subprocesses; the tests read only the PDF, the page images, stderr and the
// exit code.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractText, getDocumentProxy } from "unpdf";
import { buildSource, expectReferenceImages } from "./reference-image";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures", "labels");
const styles = join(import.meta.dir, "fixtures", "styles");
const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load
// The page-margin-top role of the gulf style: text above it is the running header (#21).
const MARGIN_TOP_PT = (14 * 72) / 25.4;

let workDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-labels-"));
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

function folio(...args: string[]) {
  const run = Bun.spawnSync(["bun", cli, ...args], { stdout: "pipe", stderr: "pipe" });
  return { exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
}

/** Copies a fixture into its own work folder (one per copy name) and returns the copy's path. */
function fixtureSource(name: string, copy = name): string {
  const dir = join(workDir, copy);
  mkdirSync(dir, { recursive: true });
  const source = join(dir, `${name}.md`);
  copyFileSync(join(fixtures, `${name}.md`), source);
  return source;
}

/** The 1-based line of the fixture that holds the marker text. */
function lineOf(name: string, marker: string): number {
  const index = readFileSync(join(fixtures, `${name}.md`), "utf8").split("\n").findIndex((line) => line.includes(marker));
  if (index < 0) throw new Error(`marker not in fixture ${name}: ${marker}`);
  return index + 1;
}

/** The PDF of a built source, its text with white space runs as one space. */
async function pdfText(source: string): Promise<string> {
  const pdf = await getDocumentProxy(new Uint8Array(readFileSync(source.replace(/\.md$/, "") + "/" + source.split("/").at(-1)!.replace(/\.md$/, ".pdf"))));
  return (await extractText(pdf, { mergePages: true })).text.replace(/\s+/g, " ");
}

function count(text: string, part: string): number {
  return text.split(part).length - 1;
}

/** Expects each text once, and each after the one before it. */
function expectOnceInOrder(text: string, parts: string[]): void {
  let from = 0;
  for (const part of parts) {
    expect(count(text, part), `"${part}" once`).toBe(1);
    const at = text.indexOf(part);
    expect(at, `"${part}" after the text before it`).toBeGreaterThanOrEqual(from);
    from = at + part.length;
  }
}

describe("label and title highlight", () => {
  test(
    "a labelled title with marked words builds in Gulf, and the text holds the label and the full title once, in reading order",
    async () => {
      const source = fixtureSource("page");
      const run = folio("build", source);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const text = await pdfText(source);
      expectOnceInOrder(text, ["Triage", "How a walk-in visit finds the right room", "Sources", "Where the 48,200 visits came from", "Visits in 2026", "Median wait", "19 minutes"]);
      // The style draws the brackets of a bracket label; they are not text.
      expect(text).not.toContain("[");
      expect(text).not.toContain("]");
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a labelled slide title with marked words builds in Gulf, and each slide's text holds the label and the full title once, in reading order",
    async () => {
      const source = fixtureSource("deck");
      const run = folio("build", source);
      // The PowerPoint file holds each label as plain text and says so (src/deck-pptx.ts); nothing else is on stderr.
      expect(run.stderr.split("\n").filter((line) => line !== "" && !line.endsWith("the PowerPoint file holds this label as plain text"))).toEqual([]);
      expect(run.exitCode).toBe(0);
      const text = await pdfText(source);
      expectOnceInOrder(text, ["Annual review 2026", "Shorter waits at every clinic, with more visits seen", "Network board report", "Visits", "Where the 48,200 visits came from", "Chronic care"]);
      expect(text).not.toContain("[");
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a marked section title is whole in the contents list, the running header and the bookmark",
    async () => {
      const source = fixtureSource("report");
      const run = folio("build", source);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const titles = ["How a walk-in visit finds the right room", "Where the visits came from"];
      const pdf = await getDocumentProxy(new Uint8Array(readFileSync(join(workDir, "report", "report", "report.pdf"))));
      const page = await pdf.getPage(1);
      const top = (page.view[3] ?? 0) - MARGIN_TOP_PT;
      const items = (await page.getTextContent()).items.flatMap((item) => ("str" in item ? [{ str: item.str + (item.hasEOL ? "\n" : ""), y: item.transform[5] as number }] : []));
      const body = items.filter((i) => i.y <= top).map((i) => i.str).join("").replace(/\s+/g, " ");
      const header = items.filter((i) => i.y > top).map((i) => i.str).join("").replace(/\s+/g, "");
      // Each title: once as its contents entry, once as its heading.
      for (const title of titles) expect(count(body, title), title).toBe(2);
      expect(header).toBe(titles[0]!.replace(/\s+/g, ""));
      const outline = ((await pdf.getOutline()) ?? []) as { title: string; items: { title: string }[] }[];
      const bookmarks = outline.flatMap((item) => [item.title, ...item.items.map((child) => child.title)]);
      for (const title of titles) expect(bookmarks).toContain(title);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "two styles that differ only in the label variant give equal text and different page images",
    async () => {
      const bracket = fixtureSource("page", "label-bracket");
      const pill = fixtureSource("page", "label-pill");
      const [bracketPage] = buildSource(bracket, { style: join(styles, "harbour") });
      const [pillPage] = buildSource(pill, { style: join(styles, "harbour-pill") });
      expect(await pdfText(pill)).toBe(await pdfText(bracket));
      expect(readFileSync(pillPage!).equals(readFileSync(bracketPage!))).toBe(false);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "two styles that differ only in the title highlight variant give equal text and different page images",
    async () => {
      const grey = fixtureSource("page", "mark-grey-part");
      const marker = fixtureSource("page", "mark-marker");
      const [greyPage] = buildSource(grey, { style: join(styles, "harbour") });
      const [markerPage] = buildSource(marker, { style: join(styles, "harbour-marker") });
      expect(await pdfText(marker)).toBe(await pdfText(grey));
      expect(readFileSync(markerPage!).equals(readFileSync(greyPage!))).toBe(false);
    },
    BUILD_TIMEOUT_MS,
  );

  test("a mark in body text fails with the file, the line and the reason", () => {
    const source = fixtureSource("mark-in-body");
    const run = folio("build", source);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${source}:${lineOf("mark-in-body", ":mark[")}: mark \`:mark[by eight minutes]\`: a mark is allowed only in a heading or a slide title`);
  });

  // #57: white space between the brackets is no words.
  test("a label and a mark with only white space between the brackets fail with the file, the line and the reason", () => {
    const source = fixtureSource("blank-words");
    const run = folio("build", source);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${source}:${lineOf("blank-words", ":label[")}: label \`:label[ ]\`: write :label[words], with words and no {attributes}`);
    expect(run.stderr).toContain(`${source}:${lineOf("blank-words", ":mark[")}: mark \`:mark[ ]\`: write :mark[words], with words and no {attributes}`);
  });

  test("a label that is not on its own line directly above a heading fails with the file, the line and the reason", () => {
    const source = fixtureSource("label-misplaced");
    const run = folio("build", source);
    expect(run.exitCode).toBe(1);
    const reason = "write a label on its own line, directly above a heading or a slide title";
    expect(run.stderr).toContain(`${source}:${lineOf("label-misplaced", ":label[Triage]")}: label \`:label[Triage]\`: ${reason}`);
    expect(run.stderr).toContain(`${source}:${lineOf("label-misplaced", "a :label[Triage] tag")}: label \`:label[Triage]\`: ${reason}`);
  });

  test("in a deck, a label and a mark outside a slide title region fail with the file, the line and the reason", () => {
    const source = fixtureSource("deck-misplaced");
    const run = folio("build", source);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`${source}:${lineOf("deck-misplaced", ":label[Visits]")}: label \`:label[Visits]\`: write a label on its own line`);
    expect(run.stderr).toContain(`${source}:${lineOf("deck-misplaced", ":mark[")}: mark \`:mark[the most visits]\`: a mark is allowed only in a heading or a slide title`);
  });

  test("describe prints the label and the mark with their variants and an example", () => {
    const label = folio("describe", "label");
    expect(label.exitCode).toBe(0);
    expect(label.stdout).toContain("variants: pill, bracket\n");
    expect(label.stdout).toContain(":label[");
    const mark = folio("describe", "mark");
    expect(mark.exitCode).toBe(0);
    expect(mark.stdout).toContain("variants: grey-part, marker\n");
    expect(mark.stdout).toContain(":mark[");
  });

  // T5: the Gulf look of #29 (styles/gulf/DESIGN.md: bracket label, grey part).
  test("the labelled page in Gulf equals its stored reference image", () => expectReferenceImages("labels/page", "labels-page-gulf"), BUILD_TIMEOUT_MS);
  test("the labelled slides in Gulf equal their stored reference images", () => expectReferenceImages("labels/deck", "labels-deck-gulf"), BUILD_TIMEOUT_MS);
});
