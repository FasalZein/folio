// T1, T4, D39, D68, D74 (#45): the bar chart of a chart slide is a native
// PowerPoint chart with an embedded workbook. These tests run `folio build`
// on deck fixtures and read the PowerPoint file as a package: the slide, its
// chart part and the workbook embedded in the chart part.
//
// This file imports the text parity check (T4, D127) on purpose: one test
// changes a value in the chart cache of a built PowerPoint file by hand and
// proves the check names the slide. No source given to `folio build` can make
// that file, so the test calls the check directly on the edited package.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { parse } from "opentype.js";
import { checkTextParity } from "../src/build-checks";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures");
const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load

type Parts = Record<string, Uint8Array>;
type Built = { parts: Parts; stderr: string; pdf: string; pptx: string };

let workDir: string;
const built: Record<string, Built> = {};

/** The decks under test: the worst-case chart slide (a grouped value, names outside ASCII) and one with mixed number forms and a symbol unit. */
const DECKS = { worst: "slide-layouts/worst-case-chart.md", formats: "bar-chart/chart-slide-formats.md", grouped: "bar-chart/chart-slide-grouped-zero.md", negative: "bar-chart/chart-slide-negative.md" } as const;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-native-chart-"));
  for (const [name, source] of Object.entries(DECKS)) {
    const dir = join(workDir, name);
    mkdirSync(dir);
    copyFileSync(join(fixtures, source), join(dir, "source.md"));
    const run = Bun.spawnSync(["bun", cli, "build", join(dir, "source.md")], { stdout: "pipe", stderr: "pipe" });
    if (run.exitCode !== 0) throw new Error(`${source} did not build:\n${run.stderr.toString()}`);
    const pptx = join(dir, "source", "source.pptx");
    built[name] = { parts: unzipSync(new Uint8Array(readFileSync(pptx))), stderr: run.stderr.toString(), pdf: join(dir, "source", "source.pdf"), pptx };
  }
}, BUILD_TIMEOUT_MS * 3);

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

const text = (parts: Parts, name: string) => strFromU8(parts[name]!);

/** The target of the one relationship of a type in a rels part, resolved against the folder of its source part. */
function related(parts: Parts, source: string, type: string): string[] {
  const folder = source.slice(0, source.lastIndexOf("/"));
  const rels = text(parts, `${folder}/_rels/${source.slice(folder.length + 1)}.rels`);
  return [...rels.matchAll(/<Relationship\b[^>]*>/g)]
    .map(([rel]) => rel)
    .filter((rel) => rel.includes(`/relationships/${type}"`))
    .map((rel) => {
      const target = rel.match(/Target="([^"]+)"/)![1]!;
      if (target.startsWith("/")) return target.slice(1);
      const path = [...folder.split("/")];
      for (const step of target.split("/")) step === ".." ? path.pop() : path.push(step);
      return path.join("/");
    });
}

/** The chart part of slide 1. */
function chartPart(deck: Built): string {
  const charts = related(deck.parts, "ppt/slides/slide1.xml", "chart");
  expect(charts).toHaveLength(1);
  return charts[0]!;
}

/** The cells of the first sheet of a workbook, by reference ("A2"), each as text. */
function workbookCells(xlsx: Uint8Array): Record<string, string> {
  const book = unzipSync(xlsx);
  const strings = [...strFromU8(book["xl/sharedStrings.xml"]!).matchAll(/<si>([\s\S]*?)<\/si>/g)].map(([, si]) => [...si!.matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map(([, t]) => t).join(""));
  const sheet = strFromU8(book["xl/worksheets/sheet1.xml"]!);
  return Object.fromEntries(
    [...sheet.matchAll(/<c r="([A-Z]+\d+)"([^>]*)>(?:<f>[^<]*<\/f>)?<v>([^<]*)<\/v><\/c>/g)].map(([, ref, attrs, v]) => [ref!, attrs!.includes('t="s"') ? strings[Number(v)]! : v!]),
  );
}

/** The cells a formula such as Sheet1!$B$2:$B$8 names, in order. */
function cellsOf(formula: string): string[] {
  const [, from, to] = formula.replaceAll("$", "").match(/!([A-Z]+\d+)(?::([A-Z]+\d+))?$/)!;
  const col = from!.match(/[A-Z]+/)![0];
  const first = Number(from!.slice(col.length));
  const last = to === undefined ? first : Number(to.slice(col.length));
  return Array.from({ length: last - first + 1 }, (_, i) => `${col}${first + i}`);
}

const points = (xml: string) => [...xml.matchAll(/<c:pt idx="(\d+)">\s*<c:v>([^<]*)<\/c:v>/g)].map(([, , v]) => v!.replace(/&amp;/g, "&"));

/** The source values of a fixture, ranked largest first as the chart draws them (Gulf "Chart rules"). */
const SOURCES = {
  worst: {
    takeaway: "North Bay cut its wait the most: 43 to 22 minutes a visit",
    rows: [["North Bay walk-in centre", 1021], ["Harbour", 9], ["Old Town", 7], ["Riverside", 6], ["Ørestad", 2], ["Kōbe", 1], ["West End", 0]],
    name: "Minutes saved per visit, 2025 to 2026, at each clinic in the network",
  },
  formats: {
    takeaway: "Riverside grew its evening share the most",
    rows: [["Old Town", 1500], ["Riverside", 1200], ["Kōbe", 3], ["Harbour", 2.5], ["North Bay", 0.75]],
    name: "Share of visits after 6 pm, 2026",
  },
  // D82: "0,000" is a grouped value; it prints as written.
  grouped: {
    takeaway: "Harbour added the most visits",
    rows: [["Harbour", 14900], ["Riverside", 1], ["Old Town", 0]],
    name: "Visits added, 2026",
    labels: ["14,900 visits", "1 visits", "0,000 visits"],
  },
  // D101: mixed signs, Eurostat tec00115 (real GDP growth 2023); the label is not native yet.
  negative: {
    takeaway: "Germany shrank in 2023 while Spain grew 2.4%",
    rows: [["Spain", 2.4], ["France", 1.6], ["Poland", 0.2], ["Czechia", 0], ["Sweden", -0.2], ["Germany", -1], ["Estonia", -2.9], ["Ireland", -3.3]],
    name: "Real GDP growth, 2023 (Eurostat)",
  },
} as const;

/** The Gulf body font file, for an independent width of the longest value label. */
const bodyFont = parse(readFileSync(join(import.meta.dir, "..", "styles", "gulf", "fonts", "HankenGrotesk[wght].ttf")).buffer as ArrayBuffer);
/** Gulf body size on a slide: 9.5 pt times the slide type scale 1.5. */
const LABEL_SIZE_PT = 9.5 * 1.5;
const EMU_PER_PT = 12700;

describe("native bar chart on the chart slide (#45)", () => {
  for (const name of Object.keys(DECKS) as (keyof typeof DECKS)[]) {
    test(`${name}: the chart part is a native bar chart with one series; the embedded workbook holds the source values and the chart cache equals them`, () => {
      const deck = built[name]!;
      const chart = chartPart(deck);
      const xml = text(deck.parts, chart);
      expect(text(deck.parts, "ppt/slides/slide1.xml")).toContain("<c:chart ");
      expect(xml.match(/<c:barChart>/g)).toHaveLength(1);
      expect(xml).toContain('<c:barDir val="bar"/>');
      const series = xml.match(/<c:ser>[\s\S]*?<\/c:ser>/g)!;
      expect(series).toHaveLength(1);
      const ser = series[0]!;
      const source = SOURCES[name];
      // The chart cache: the series name, the categories and the values.
      const tx = ser.match(/<c:tx>[\s\S]*?<\/c:tx>/)![0];
      const cat = ser.match(/<c:cat>[\s\S]*?<\/c:cat>/)![0];
      const val = ser.match(/<c:val>[\s\S]*?<\/c:val>/)![0];
      expect(points(tx)).toEqual([source.name]);
      expect(points(cat)).toEqual(source.rows.map(([category]) => category));
      expect(points(val).map(Number)).toEqual(source.rows.map(([, value]) => value));
      // The workbook: the cells that the series formulas name hold the same values.
      const workbooks = related(deck.parts, chart, "package");
      expect(workbooks).toHaveLength(1);
      expect(xml).toMatch(/<c:externalData r:id="[^"]+">/);
      const cells = workbookCells(deck.parts[workbooks[0]!]!);
      const formula = (block: string) => block.match(/<c:f>([^<]*)<\/c:f>/)![1]!;
      expect(cellsOf(formula(tx)).map((ref) => cells[ref])).toEqual([source.name]);
      expect(cellsOf(formula(cat)).map((ref) => cells[ref])).toEqual(source.rows.map(([category]) => category));
      expect(cellsOf(formula(val)).map((ref) => Number(cells[ref]))).toEqual(source.rows.map(([, value]) => value));
    });

    test(`${name}: the chart part has no grid lines, no legend, no value axis and no title, and its data labels show the values`, () => {
      const xml = text(built[name]!.parts, chartPart(built[name]!));
      expect(xml).not.toMatch(/<c:(major|minor)Gridlines\b/);
      expect(xml).not.toMatch(/<c:legend\b/);
      expect(xml).not.toMatch(/<c:title\b/);
      expect(xml).toContain('<c:autoTitleDeleted val="1"/>');
      expect(xml.match(/<c:valAx>[\s\S]*?<\/c:valAx>/)![0]).toContain('<c:delete val="1"/>');
      const labels = xml.match(/<c:ser>[\s\S]*?<\/c:ser>/)![0].match(/<c:dLbls>[\s\S]*?<\/c:dLbls>/)![0];
      expect(labels).toContain('<c:showVal val="1"/>');
      expect(labels).toContain('<c:dLblPos val="outEnd"/>');
    });

    test(`${name}: the chart part holds no literal colour and no literal font name; its colours and fonts are theme references`, () => {
      const xml = text(built[name]!.parts, chartPart(built[name]!));
      expect(xml.match(/<a:(srgbClr|sysClr|scrgbClr|hslClr|prstClr)\b[^>]*>/g) ?? []).toEqual([]);
      const faces = [...xml.matchAll(/<a:(?:latin|ea|cs|sym)\b[^>]*typeface="([^"]*)"/g)].map(([, face]) => face!);
      expect(faces.length).toBeGreaterThan(0);
      expect(faces.filter((face) => !face.startsWith("+"))).toEqual([]);
      expect(xml).toMatch(/<a:schemeClr val="[a-z0-9]+"\/>/);
      // The chart's own text style names the theme body font: without it PowerPoint draws the category axis in Calibri.
      expect(xml.match(/<\/c:chart>\s*(?:<c:spPr>[\s\S]*?<\/c:spPr>)?\s*<c:txPr>[\s\S]*?<\/c:txPr>/)?.[0]).toContain('<a:latin typeface="+mn-lt"/>');
    });

    test(`${name}: the takeaway is the slide title, the chart is written with no plain-text notice, and the text parity check passes`, async () => {
      const deck = built[name]!;
      const slide = text(deck.parts, "ppt/slides/slide1.xml");
      const title = [...slide.matchAll(/<p:sp>([\s\S]*?)<\/p:sp>/g)].map(([, sp]) => sp!).find((sp) => /<p:ph\b[^>]*type="title"/.test(sp))!;
      expect([...title.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(([, t]) => t).join("")).toBe(SOURCES[name].takeaway);
      // The label is not native yet (it is plain text with a notice on every layout); the chart has no notice.
      for (const line of deck.stderr.split("\n").filter((l) => l !== "")) expect(line).toMatch(/: slide 1: region "chart": the PowerPoint file holds this label as plain text$/);
      expect(await checkTextParity(new Uint8Array(readFileSync(deck.pdf)), new Uint8Array(readFileSync(deck.pptx)))).toEqual([]);
    });
  }

  for (const name of ["worst", "grouped"] as const) {
    test(`${name}: the value axis maximum and a pinned plot area leave room for the longest value label right of the top bar (PowerPoint draws it over the bar otherwise)`, () => {
      const deck = built[name]!;
      const xml = text(deck.parts, chartPart(deck));
      const max = Number(xml.match(/<c:valAx>[\s\S]*?<c:max val="([^"]+)"\/>/)?.[1]);
      const plotShare = Number(xml.match(/<c:plotArea><c:layout><c:manualLayout>[\s\S]*?<c:w val="([^"]+)" ?\/>/)?.[1]);
      const frame = text(deck.parts, "ppt/slides/slide1.xml").match(/<p:graphicFrame>[\s\S]*?<a:ext cx="(\d+)"/)![1]!;
      const plotPt = (Number(frame) / EMU_PER_PT) * plotShare;
      const rows = SOURCES[name].rows;
      const largest = Math.max(...rows.map(([, value]) => value));
      // The longest label as the HTML prints it, measured from the font file at the regular weight.
      const labels = name === "worst" ? rows.map(([, value]) => `${value.toLocaleString("en-US")} min`) : SOURCES.grouped.labels;
      const width = (label: string) => ([...label].reduce((sum, ch) => sum + (bodyFont.charToGlyph(ch).advanceWidth ?? 0), 0) * LABEL_SIZE_PT) / bodyFont.unitsPerEm;
      const longest = Math.max(...labels.map(width));
      expect(max).toBeGreaterThan(largest);
      expect((1 - largest / max) * plotPt).toBeGreaterThan(longest);
    });
  }

  test("D101: with negative values the axis range comes from the data with room for the outside labels at both ends; the names sit at \"low\", the values \"outside end\", and the category axis (the zero line) crosses the value axis at 0", () => {
    const deck = built.negative!;
    const xml = text(deck.parts, chartPart(deck));
    const valAx = xml.match(/<c:valAx>[\s\S]*?<\/c:valAx>/)![0];
    const catAx = xml.match(/<c:catAx>[\s\S]*?<\/c:catAx>/)![0];
    const min = Number(valAx.match(/<c:min val="([^"]+)"\/>/)?.[1]);
    const max = Number(valAx.match(/<c:max val="([^"]+)"\/>/)?.[1]);
    const plotShare = Number(xml.match(/<c:plotArea><c:layout><c:manualLayout>[\s\S]*?<c:w val="([^"]+)" ?\/>/)?.[1]);
    const frame = text(deck.parts, "ppt/slides/slide1.xml").match(/<p:graphicFrame>[\s\S]*?<a:ext cx="(\d+)"/)![1]!;
    const perPt = (max - min) / ((Number(frame) / EMU_PER_PT) * plotShare);
    const width = (label: string) => ([...label].reduce((sum, ch) => sum + (bodyFont.charToGlyph(ch).advanceWidth ?? 0), 0) * LABEL_SIZE_PT) / bodyFont.unitsPerEm;
    // The longest label on each side, as the HTML prints it, at the regular weight: "-3.3%" left of Ireland's bar, "2.4%" right of Spain's.
    expect((-3.3 - min) / perPt).toBeGreaterThan(width("-3.3%"));
    expect((max - 2.4) / perPt).toBeGreaterThan(width("2.4%"));
    expect(catAx).toContain('<c:tickLblPos val="low"/>');
    expect(catAx).toMatch(/<c:crosses val="autoZero"\/>|<c:crossesAt val="0"\/>/);
    expect(xml.match(/<c:ser>[\s\S]*?<\/c:ser>/)![0].match(/<c:dLbls>[\s\S]*?<\/c:dLbls>/)![0]).toContain('<c:dLblPos val="outEnd"/>');
    // Edit Data: no value is fixed past the workbook; the workbook holds the source values with their sign (checked above).
    expect(min).toBeLessThan(-3.3);
    expect(max).toBeGreaterThan(2.4);
  });

  test("D82: a grouped value with a leading zero (\"0,000\") prints as written in its value label", () => {
    const ser = text(built.grouped!.parts, chartPart(built.grouped!)).match(/<c:ser>[\s\S]*?<\/c:ser>/)![0];
    expect(ser).toMatch(/<c:dLbl><c:idx val="2"\/><c:numFmt formatCode="0,000&quot; visits&quot;"/);
  });

  // #80: the per-point labels once went into the chart through a replacement
  // string, so a unit holding "$&" put the matched XML into a format code.
  test('#80: a unit holding "$&" prints as written in every value label, the series\' and each point\'s own', () => {
    const dir = join(workDir, "replacement-unit");
    mkdirSync(dir);
    copyFileSync(join(fixtures, "bar-chart/chart-slide-replacement-unit.md"), join(dir, "source.md"));
    const run = Bun.spawnSync(["bun", cli, "build", join(dir, "source.md")], { stdout: "pipe", stderr: "pipe" });
    if (run.exitCode !== 0) throw new Error(`the deck did not build:\n${run.stderr.toString()}`);
    const parts = unzipSync(new Uint8Array(readFileSync(join(dir, "source", "source.pptx"))));
    const labels = text(parts, chartPart({ parts } as Built)).match(/<c:dLbls>[\s\S]*?<\/c:dLbls>/)![0];
    // "3" and "1" take the series format; "2.50" (index 1) has its own.
    expect([...labels.matchAll(/<c:numFmt formatCode="([^"]*)"/g)].map(([, code]) => code)).toEqual(['0.00&quot;$&amp;&quot;', '0&quot;$&amp;&quot;']);
    expect(labels).toMatch(/^<c:dLbls><c:dLbl><c:idx val="1"\/><c:numFmt formatCode="0.00&quot;\$&amp;&quot;" sourceLinked="0"\/>/);
  }, BUILD_TIMEOUT_MS);

  test("the text parity check reads the chart: a changed value in the chart cache names the slide", async () => {
    const deck = built.worst!;
    const chart = chartPart(deck);
    const parts = { ...deck.parts, [chart]: strToU8(text(deck.parts, chart).replace("<c:v>9</c:v>", "<c:v>8</c:v>")) };
    expect(await checkTextParity(new Uint8Array(readFileSync(deck.pdf)), zipSync(parts))).toEqual([
      'slide 1: the PowerPoint text differs from the PDF text (whitespace left out): the PDF has "9" where the PowerPoint file has "8"',
    ]);
  });

  test("the highlight bar is drawn in the panel colour and the other bars in the tile colour, by theme reference", () => {
    const ser = text(built.worst!.parts, chartPart(built.worst!)).match(/<c:ser>[\s\S]*?<\/c:ser>/)![0];
    // D76 slots: dark 2 is panel (tx2 in the master colour map), accent 2 is tile.
    const seriesFill = ser.replace(/<c:dPt>[\s\S]*?<\/c:dPt>/g, "").replace(/<c:dLbls>[\s\S]*?<\/c:dLbls>/g, "").match(/<c:spPr>[\s\S]*?<\/c:spPr>/)![0];
    expect(seriesFill).toContain('<a:schemeClr val="accent2"/>');
    const dPts = ser.match(/<c:dPt>[\s\S]*?<\/c:dPt>/g)!;
    expect(dPts).toHaveLength(1);
    expect(dPts[0]).toContain('<c:idx val="0"/>');
    expect(dPts[0]).toContain('<a:schemeClr val="tx2"/>');
  });
});
