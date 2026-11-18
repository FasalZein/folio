// T1, T4, #44, D66: the timeline and the decision tree in PowerPoint. These
// tests run `folio build` on the sample deck (slide 3 is a timeline) and on
// the decision tree deck fixture, and read the outputs: the PowerPoint
// package (a zip of XML parts), the PDF and the HTML file. Each diagram must
// be one group of native shapes written from the diagram data, not a
// picture. The test reads the HTML renderer's places from the built HTML file
// in Chrome: an independent reference for the renderer, which never reads Chrome.
// The build runs the text parity check (T4) on every deck and exits 1 with a
// `build check "text parity" failed` line when it fails, so build() throws; the
// tests read the exit code and stderr and call nothing in src/.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { chromium } from "playwright";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const sampleDeck = join(import.meta.dir, "..", "samples", "deck.md");
const treeDeck = join(import.meta.dir, "fixtures", "decision-tree", "deck.md");
const outsideDeck = join(import.meta.dir, "fixtures", "deck", "timeline-outside-names.md");
const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load
/** DrawingML units per stage pixel: 914400 per inch, 144 stage pixels per inch (1920 over 13.333 inches). */
const EMU_PER_STAGE_PX = 914400 / 144;

let workDir: string;
type Built = { pptx: Uint8Array; pdf: Uint8Array; html: string; stderr: string };
const built: Record<string, Built> = {};

function build(name: string, source: string): Built {
  const dir = join(workDir, name);
  mkdirSync(dir, { recursive: true });
  const copy = join(dir, "source.md");
  copyFileSync(source, copy);
  const run = Bun.spawnSync(["bun", cli, "build", copy], { stdout: "pipe", stderr: "pipe" });
  if (run.exitCode !== 0) throw new Error(`${name} did not build:\n${run.stderr.toString()}`);
  const out = join(dir, "source");
  return { pptx: new Uint8Array(readFileSync(join(out, "source.pptx"))), pdf: new Uint8Array(readFileSync(join(out, "source.pdf"))), html: join(out, "source.html"), stderr: run.stderr.toString() };
}

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-diagrams-"));
  built.sample = build("sample", sampleDeck);
  built.tree = build("tree", treeDeck);
  built.outside = build("outside", outsideDeck);
}, BUILD_TIMEOUT_MS * 3);

afterAll(() => rmSync(workDir, { recursive: true, force: true }));

const xmlParts = (pptx: Uint8Array) => Object.fromEntries(Object.entries(unzipSync(pptx)).filter(([name]) => /\.(xml|rels)$/.test(name)).map(([name, bytes]) => [name, strFromU8(bytes)]));
const slidePart = (pptx: Uint8Array, n: number) => xmlParts(pptx)[`ppt/slides/slide${n}.xml`]!;
function layoutPart(pptx: Uint8Array, n: number): string {
  const parts = xmlParts(pptx);
  const target = parts[`ppt/slides/_rels/slide${n}.xml.rels`]!.match(/Target="\.\.\/slideLayouts\/(slideLayout\d+\.xml)"/)![1]!;
  return parts[`ppt/slideLayouts/${target}`]!;
}

type StageBox = { x: number; y: number; width: number; height: number };
const px = (emu: string | undefined) => Number(emu) / EMU_PER_STAGE_PX;
function xfrmBox(xml: string): StageBox {
  const off = xml.match(/<a:off x="(-?\d+)" y="(-?\d+)"\/>/);
  const ext = xml.match(/<a:ext cx="(\d+)" cy="(\d+)"\/>/);
  return { x: px(off?.[1]), y: px(off?.[2]), width: px(ext?.[1]), height: px(ext?.[2]) };
}

type Shape = { xml: string; box: StageBox; geometry: string | undefined; custom: boolean; fill: string | undefined; noFill: boolean; text: string };

/** The shapes of a part of a slide in drawing order, with their box in stage pixels, their shape fill and their text. */
function shapes(xml: string): Shape[] {
  return [...xml.matchAll(/<p:sp>([\s\S]*?)<\/p:sp>/g)].map(([, sp]) => {
    const spPr = sp!.match(/<p:spPr>([\s\S]*?)<\/p:spPr>/)?.[1] ?? "";
    return {
      xml: sp!,
      box: xfrmBox(spPr),
      geometry: spPr.match(/<a:prstGeom prst="(\w+)"/)?.[1],
      custom: /<a:custGeom>/.test(spPr),
      fill: spPr.match(/^(?:(?!<a:ln\b)[\s\S])*?<a:solidFill><a:schemeClr val="(\w+)"/)?.[1],
      noFill: /^(?:(?!<a:ln\b)[\s\S])*?<a:noFill\/>/.test(spPr),
      text: [...sp!.matchAll(/<a:p>([\s\S]*?)<\/a:p>/g)].map(([, p]) => [...p!.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(([, t]) => t).join("")).filter((p) => p !== "").join(" "),
    };
  });
}

/** The one group of a slide: its frame in stage pixels and its child shapes. */
function diagramGroup(xml: string): { box: StageBox; children: Shape[]; xml: string } {
  const groups = [...xml.matchAll(/<p:grpSp>([\s\S]*)<\/p:grpSp>/g)];
  expect(groups).toHaveLength(1);
  const inner = groups[0]![1]!;
  return { box: xfrmBox(inner.match(/<p:grpSpPr>([\s\S]*?)<\/p:grpSpPr>/)![1]!), children: shapes(inner), xml: inner };
}

// tsconfig has no DOM types: the globals used inside page.evaluate, as tests/html-output.test.ts does.
type Rect = { left: number; top: number; width: number; height: number };
type BrowserGlobals = { document: { fonts: { ready: Promise<unknown> } } };
type BrowserElement = { getBoundingClientRect(): Rect; querySelectorAll(selector: string): ArrayLike<BrowserElement>; innerText: string };

/** The boxes, in stage pixels, of the elements the selector finds on one slide of the built HTML, as Chrome lays them out. */
async function htmlBoxes(html: string, slide: number, selector: string) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(`file://${html}`);
    await page.evaluate(() => (globalThis as unknown as BrowserGlobals).document.fonts.ready);
    return await page.$$eval(`section.slide[data-slide="${slide}"]`, (slides, sel) => {
      const s = slides[0] as unknown as BrowserElement;
      const frame = s.getBoundingClientRect();
      const scale = 1920 / frame.width;
      return Array.from(s.querySelectorAll(sel)).map((el) => {
        const r = el.getBoundingClientRect();
        return { x: (r.left - frame.left) * scale, y: (r.top - frame.top) * scale, width: r.width * scale, height: r.height * scale, text: el.innerText };
      });
    }, selector);
  } finally {
    await browser.close();
  }
}

function expectSameBox(what: string, actual: StageBox, expected: StageBox) {
  for (const key of ["x", "y", "width", "height"] as const) {
    expect({ what, key, within: Math.abs(actual[key] - expected[key]) <= 1, actual: actual[key] }).toEqual({ what, key, within: true, actual: actual[key] });
  }
}

const literalColours = (xml: string) => xml.match(/<a:(srgbClr|sysClr|scrgbClr|hslClr|prstClr)\b[^>]*>/g) ?? [];
const literalFaces = (xml: string) => [...xml.matchAll(/<a:(?:latin|ea|cs|sym)\b[^>]*typeface="([^"]*)"/g)].map(([, face]) => face!).filter((face) => !face.startsWith("+"));

const PHASES = ["Hire 12 nurses", "Evening slots at North Bay", "Harbour and Old Town", "Telehealth triage line", "Board review"];
const TREE_NODES = ["Pilot request", "Fits the roadmap?", "Budget this quarter?", "Park in backlog", "Run a four-week pilot", "Plan for next quarter", "Review with sponsors"];
/** A line: a freeform path with no fill and no text, so it can be edited, and with no connection to a box. */
const isLine = (s: Shape) => s.custom && s.noFill && s.text === "";

describe("timeline in PowerPoint (#44)", () => {
  test("the timeline is one group of native shapes, one bar shape per phase holding its name, and the slide holds no picture", () => {
    const xml = slidePart(built.sample!.pptx, 3);
    expect(xml).not.toContain("<p:pic>");
    const group = diagramGroup(xml);
    const bars = group.children.filter((s) => s.fill === "accent2" || s.fill === "tx2");
    expect(bars.map((b) => b.geometry)).toEqual(PHASES.map(() => "roundRect"));
    expect(bars.map((b) => b.text)).toEqual(PHASES);
    // The current phase (Evening slots) is the panel; the others are the tint.
    expect(bars.map((b) => b.fill)).toEqual(["accent2", "tx2", "accent2", "accent2", "accent2"]);
    expect(group.children.filter((s) => s.text !== "").map((s) => s.text)).toEqual(["Q1", "Q2", "Q3", "Q4", ...PHASES]);
  });

  test("the timeline group and each bar have the HTML renderer's place and size, within one stage pixel", async () => {
    const group = diagramGroup(slidePart(built.sample!.pptx, 3));
    const [card] = await htmlBoxes(built.sample!.html, 3, '[data-region="timeline"] > .diagram');
    expectSameBox("timeline group", group.box, card!);
    const pills = await htmlBoxes(built.sample!.html, 3, '[data-region="timeline"] .diagram-pill');
    const bars = group.children.filter((s) => s.fill === "accent2" || s.fill === "tx2");
    expect(bars).toHaveLength(pills.length);
    bars.forEach((bar, i) => expectSameBox(`bar ${i + 1}`, bar.box, pills[i]!));
  }, BUILD_TIMEOUT_MS);

  test("a name wider than its bar is a text box just after the bar, or just before it, as the HTML places it; notes sit under their bar", async () => {
    const group = diagramGroup(slidePart(built.outside!.pptx, 1));
    const bars = group.children.filter((s) => s.fill === "accent2" || s.fill === "tx2");
    expect(bars.map((b) => b.text)).toEqual(["Hire 12 nurses", "", ""]);
    const pills = await htmlBoxes(built.outside!.html, 1, '[data-region="timeline"] .diagram-pill');
    bars.forEach((bar, i) => expectSameBox(`bar ${i + 1}`, bar.box, pills[i]!));
    // Chrome's choice per pill (src/diagram.ts PLACE_NAMES): inside, after or before.
    const places = await htmlBoxes(built.outside!.html, 1, '[data-region="timeline"] .diagram-pill .diagram-name');
    const side = (name: StageBox, pill: StageBox) => (name.x >= pill.x + pill.width - 1 ? "after" : name.x + name.width <= pill.x + 1 ? "before" : "inside");
    expect(pills.map((pill, i) => side(places[i]!, pill))).toEqual(["inside", "after", "before"]);
    const names = ["Agree the evening rota with every lead", "Board review and sign-off"].map((text) => group.children.find((s) => s.text === text)!);
    expect(names.map((n, i) => side(n.box, bars[i + 1]!.box))).toEqual(["after", "before"]);
    // A name outside its bar is ink (text 1) on the card, as in the HTML, and follows its bar in reading order.
    for (const n of names) expect(n.xml).toContain('<a:schemeClr val="tx1"/>');
    expect(group.children.filter((s) => s.text !== "").map((s) => s.text)).toEqual(["Q1", "Q2", "Q3", "Q4", "Hire 12 nurses", "Post the roles", "Interview", "Agree the evening rota with every lead", "Board review and sign-off"]);
    const notes = group.children.filter((s) => s.text === "Post the roles" || s.text === "Interview");
    const html = await htmlBoxes(built.outside!.html, 1, '[data-region="timeline"] .diagram-note');
    expect(notes.map((n) => n.text)).toEqual(html.map((h) => h.text.trim()));
    notes.forEach((note, i) => expect({ note: i + 1, top: Math.abs(note.box.y - html[i]!.y) <= 1 }).toEqual({ note: i + 1, top: true }));
    // The build ran the text parity check and printed nothing: no problem and no plain-text notice.
    expect(built.outside!.stderr).toBe("");
  }, BUILD_TIMEOUT_MS);
});

describe("decision tree in PowerPoint (#44)", () => {
  test("the tree is one group of 7 node shapes, 4 label text boxes and 6 editable lines, and the slide holds no picture", () => {
    const xml = slidePart(built.tree!.pptx, 1);
    expect(xml).not.toContain("<p:pic>");
    const group = diagramGroup(xml);
    const nodes = group.children.filter((s) => s.geometry === "roundRect" && TREE_NODES.includes(s.text));
    expect(nodes.map((n) => n.text)).toEqual(TREE_NODES);
    const labels = group.children.filter((s) => /^(yes|no)$/.test(s.text));
    expect(labels).toHaveLength(4);
    for (const label of labels) expect(label.xml).toContain('txBox="1"');
    const lines = group.children.filter(isLine);
    expect(lines).toHaveLength(6);
    // Not glued: no line names a start or an end shape.
    expect(group.xml).not.toMatch(/<a:(stCxn|endCxn)\b/);
    expect(group.children).toHaveLength(7 + 4 + 6);
    // The start is the panel, outcomes the tint, steps and questions the card.
    expect(nodes.map((n) => n.fill)).toEqual(["tx2", "bg2", "bg2", "accent2", "bg2", "accent2", "accent2"]);
    // Every line of this tree ends in an arrowhead.
    for (const line of lines) expect(line.xml).toMatch(/<a:tailEnd type="triangle"/);
  });

  test("the tree group and each node have the HTML renderer's place and size, within one stage pixel", async () => {
    const group = diagramGroup(slidePart(built.tree!.pptx, 1));
    const [stage] = await htmlBoxes(built.tree!.html, 1, '[data-region="statement"] .flow-stage');
    expectSameBox("tree group", group.box, stage!);
    const html = await htmlBoxes(built.tree!.html, 1, '[data-region="statement"] .flow-node');
    const nodes = group.children.filter((s) => s.geometry === "roundRect" && TREE_NODES.includes(s.text));
    expect(nodes).toHaveLength(html.length);
    nodes.forEach((node, i) => expectSameBox(`node ${node.text}`, node.box, html[i]!));
  }, BUILD_TIMEOUT_MS);
});

/** The top-level shapes of a slide part in drawing order (folio nests no group in a group): name, box, and whether each is a placeholder that holds no text. */
function topLevelShapes(xml: string) {
  return [...xml.matchAll(/<p:grpSp>[\s\S]*?<\/p:grpSp>|<p:sp>[\s\S]*?<\/p:sp>|<p:graphicFrame>[\s\S]*?<\/p:graphicFrame>/g)].map(([el]) => ({
    name: el.match(/<p:cNvPr id="\d+" name="([^"]*)"/)![1]!,
    box: xfrmBox(el),
    emptyPlaceholder: /<p:ph\b/.test(el) && !/<a:t>/.test(el),
  }));
}

/** Whether two boxes share an area (touching edges do not count). */
const overlaps = (a: StageBox, b: StageBox) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

describe("both diagrams (#44)", () => {
  const CASES = [{ deck: "sample", slide: 3 }, { deck: "tree", slide: 1 }] as const;

  // #63: in PowerPoint the owner could not select a tree node. The tree's
  // region placeholder, empty because the group fills the region, was written
  // after the group: it lay over the whole tree, took the click ("Click to add
  // title" showed over the nodes) and moved instead of the node.
  test("nothing lies over a diagram in PowerPoint: no shape drawn after the group overlaps it, and no empty placeholder overlaps it", () => {
    for (const c of CASES) {
      const top = topLevelShapes(slidePart(built[c.deck]!.pptx, c.slide));
      const g = top.findIndex((s) => s.name.endsWith("-diagram"));
      expect(g).toBeGreaterThanOrEqual(0);
      const over = (s: (typeof top)[number], i: number) => i !== g && overlaps(s.box, top[g]!.box);
      expect({ deck: c.deck, after: top.filter((s, i) => i > g && over(s, i)).map((s) => s.name) }).toEqual({ deck: c.deck, after: [] });
      expect({ deck: c.deck, empty: top.filter((s, i) => over(s, i) && s.emptyPlaceholder).map((s) => s.name) }).toEqual({ deck: c.deck, empty: [] });
    }
  });

  test("the slide parts and their layout parts hold no literal colour and no literal font name", () => {
    for (const c of CASES) {
      for (const xml of [slidePart(built[c.deck]!.pptx, c.slide), layoutPart(built[c.deck]!.pptx, c.slide)]) {
        expect(literalColours(xml)).toEqual([]);
        expect(literalFaces(xml)).toEqual([]);
      }
    }
  });

  test("the text parity check passes for both slides, and neither diagram is written as plain text", () => {
    // Both builds exited 0 (build() throws otherwise), so the build's text parity check passed.
    for (const deck of ["sample", "tree"]) expect(built[deck]!.stderr).not.toContain('build check "text parity"');
    // The sample's chart label (slide 2) is still plain text; the timeline slide (3) has no notice.
    expect(built.sample!.stderr.split("\n").filter((line) => / slide 3: /.test(line))).toEqual([]);
    expect(built.tree!.stderr).toBe("");
  });
});
