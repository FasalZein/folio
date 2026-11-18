// T1: the command is the test seam. D124 (#95): the bar chart and the ranked
// bar list set their takeaway in the title role or in the heading role, as
// the style's variant picks. These tests build the same sources with two
// fixture styles that differ only in that variant (gulf-two-families: title
// in Space Mono, heading in Hanken Grotesk) and read the outputs: the PDF text
// with its font sizes and font names, the PowerPoint slide runs, and
// `folio describe`. Expected sizes and families come from the style files.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { getDocumentProxy } from "unpdf";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures");
const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load

const STYLES = { title: join(fixtures, "styles", "gulf-two-families"), heading: join(fixtures, "styles", "gulf-two-families-heading-takeaway") } as const;
type Variant = keyof typeof STYLES;

type TypeRole = { family: string; size: string };
const styleData = JSON.parse(readFileSync(join(STYLES.title, "style.json"), "utf8")) as { roles: Record<string, TypeRole> & { "slide-type-scale": number } };
/** rem is the print body size (AGENTS.md); the body size of this style is in pt. */
const remPt = Number.parseFloat(styleData.roles.body!.size);
const sizePt = (role: Variant) => Number.parseFloat(styleData.roles[role]!.size) * remPt;

/** The sources under test: a page and a slide of each chart block, each with its takeaway's printed words. */
const SOURCES = {
  "bar chart page": { file: "bar-chart/page.md", takeaway: "North Bay cut its wait the most: 43 to 22 minutes", deck: false },
  "bar chart slide": { file: "bar-chart/chart-slide-formats.md", takeaway: "Riverside grew its evening share the most", deck: true },
  "ranked bar list page": { file: "ranked-bar-list/page.md", takeaway: "Chronic care brought the most visits, 14,900 of 48,200", deck: false },
  "ranked bar list slide": { file: "ranked-bar-list/deck.md", takeaway: "Chronic care led", deck: true },
} as const;
type SourceName = keyof typeof SOURCES;

type TextItem = { str: string; size: number; font: string };
type Built = { items: TextItem[]; pptx?: string };

let workDir: string;
const built = new Map<string, Built>();

async function pdfItems(path: string): Promise<TextItem[]> {
  // fontExtraProperties keeps each font's name, as the PDF writes it.
  const pdf = await getDocumentProxy(new Uint8Array(readFileSync(path)), { fontExtraProperties: true });
  try {
    const items: TextItem[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      // The fonts are loaded by the operator list.
      await page.getOperatorList();
      for (const item of content.items) {
        if (!("str" in item) || item.str.trim() === "") continue;
        const font = (page.commonObjs.get(item.fontName) as { name?: string }).name ?? "";
        // The vertical scale of the text matrix is the font size.
        items.push({ str: item.str.trim(), size: Math.hypot(item.transform[2], item.transform[3]), font });
      }
    }
    return items;
  } finally {
    await pdf.loadingTask.destroy();
  }
}

async function build(name: SourceName, variant: Variant): Promise<Built> {
  const dir = join(workDir, `${name.replaceAll(" ", "-")}-${variant}`);
  mkdirSync(dir, { recursive: true });
  const source = join(dir, "source.md");
  copyFileSync(join(fixtures, SOURCES[name].file), source);
  const run = Bun.spawnSync(["bun", cli, "build", source, "--style", STYLES[variant]], { stdout: "pipe", stderr: "pipe" });
  if (run.exitCode !== 0) throw new Error(`${name} with the ${variant} variant did not build:\n${run.stderr.toString()}`);
  const items = await pdfItems(join(dir, "source", "source.pdf"));
  if (!SOURCES[name].deck) return { items };
  const parts = unzipSync(new Uint8Array(readFileSync(join(dir, "source", "source.pptx"))));
  return { items, pptx: strFromU8(parts["ppt/slides/slide1.xml"]!) };
}

beforeAll(async () => {
  workDir = mkdtempSync(join(tmpdir(), "folio-takeaway-role-"));
  for (const name of Object.keys(SOURCES) as SourceName[]) {
    for (const variant of Object.keys(STYLES) as Variant[]) built.set(`${name}/${variant}`, await build(name, variant));
  }
}, BUILD_TIMEOUT_MS * 8);

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

/** The text items of the takeaway: the items whose words, in order, make up the takeaway. */
function takeawayItems(items: readonly TextItem[], takeaway: string): TextItem[] {
  const start = items.findIndex((item) => takeaway.startsWith(item.str));
  const found: TextItem[] = [];
  let joined = "";
  for (const item of items.slice(Math.max(start, 0))) {
    if (joined.length >= takeaway.length) break;
    joined = joined === "" ? item.str : `${joined} ${item.str}`;
    found.push(item);
  }
  expect(joined).toBe(takeaway);
  return found;
}

/** The PDF font name of a family: Chrome writes the family without spaces, with a subset tag and a style. */
const fontOf = (role: Variant) => styleData.roles[role]!.family.replaceAll(" ", "");

describe("chart takeaway role (D124)", () => {
  test.each(Object.keys(SOURCES) as SourceName[])("%s: the two styles print the same text, and the takeaway takes the size and family of the role the variant picks", (name) => {
    const { takeaway, deck } = SOURCES[name];
    const title = built.get(`${name}/title`)!;
    const heading = built.get(`${name}/heading`)!;
    expect(heading.items.map((item) => item.str).join(" ")).toBe(title.items.map((item) => item.str).join(" "));
    // D73: on a slide every type role is its print size times the slide type scale.
    const scale = deck ? styleData.roles["slide-type-scale"] : 1;
    for (const [variant, { items }] of [["title", title], ["heading", heading]] as const) {
      for (const item of takeawayItems(items, takeaway)) {
        expect(item.font).toContain(fontOf(variant));
        // Chrome writes sizes in whole hundredths of a px, so 14.25 pt prints as 14.24.
        expect(item.size).toBeCloseTo(sizePt(variant) * scale, 1);
      }
    }
  });

  test("bar chart slide: in the PowerPoint file the takeaway run takes the size and theme font of the role the variant picks, with the same slide text", () => {
    const { takeaway } = SOURCES["bar chart slide"];
    const scale = styleData.roles["slide-type-scale"];
    const run = (xml: string) => {
      const found = [...xml.matchAll(/<a:r>([\s\S]*?)<\/a:r>/g)].map(([, r]) => r!).find((r) => r.includes(`<a:t>${takeaway}</a:t>`));
      if (found === undefined) throw new Error("no takeaway run");
      return { size: Number(found.match(/\bsz="(\d+)"/)![1]) / 100, font: found.match(/<a:latin\b[^>]*typeface="([^"]*)"/)![1] };
    };
    const texts = (xml: string) => [...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(([, t]) => t);
    const title = built.get("bar chart slide/title")!.pptx!;
    const heading = built.get("bar chart slide/heading")!.pptx!;
    expect(texts(heading)).toEqual(texts(title));
    // Space Mono is the title family, so the theme heading font (+mj-lt); Hanken Grotesk is the body family, so the theme body font (+mn-lt, D122).
    expect(run(title)).toEqual({ size: Math.round(sizePt("title") * scale * 100) / 100, font: "+mj-lt" });
    expect(run(heading)).toEqual({ size: Math.round(sizePt("heading") * scale * 100) / 100, font: "+mn-lt" });
  });

  test.each(["bar-chart", "ranked-bar-list"])("folio describe %s lists the two takeaway variants", (component) => {
    const run = Bun.spawnSync(["bun", cli, "describe", component], { stdout: "pipe", stderr: "pipe" });
    expect(run.exitCode).toBe(0);
    expect(run.stdout.toString()).toContain("variants: title-takeaway, heading-takeaway\n");
  });
});
