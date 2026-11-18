// T1: the command is the test seam. These tests run `folio build` and
// `folio describe` as subprocesses on decision tree fixtures (#34, D37, D66,
// D67) and inspect the PDF text, the page images, stderr, the exit code and
// the output folder. The shape check of Pele's result is in
// tests/flow-placement.test.ts: no source reaches it through the command.
// The fill test reads the statement region's box from src/slide-layouts.ts:
// the box is layout data (D13), and no build output prints it.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractText, getDocumentProxy } from "unpdf";
import { SLIDE_LAYOUTS } from "../src/slide-layouts";
import { decodePng, expectReferenceImages } from "./reference-image";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures", "decision-tree");
const gulfStyle = join(import.meta.dir, "..", "styles", "gulf", "style.json");
const styleFixtures = join(import.meta.dir, "fixtures", "styles");

const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load
/** The slide stage width (D13); a deck page image is this stage, scaled. */
const STAGE_WIDTH = 1920;

let workDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-decision-tree-"));
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

function fixtureSource(name: string): string {
  const source = join(workDir, `${name}.md`);
  copyFileSync(join(fixtures, `${name}.md`), source);
  return source;
}

function folio(...args: string[]) {
  const run = Bun.spawnSync(["bun", cli, ...args], { stdout: "pipe", stderr: "pipe" });
  return { exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
}

/** The 1-based line of the fixture that holds the marker text. */
function lineOf(name: string, marker: string): number {
  const index = readFileSync(join(fixtures, `${name}.md`), "utf8").split("\n").findIndex((line) => line.includes(marker));
  if (index < 0) throw new Error(`marker not in fixture ${name}: ${marker}`);
  return index + 1;
}

async function pdfText(path: string): Promise<string> {
  const pdf = await getDocumentProxy(new Uint8Array(readFileSync(path)));
  return (await extractText(pdf, { mergePages: true })).text.replace(/\s+/g, " ");
}

/** The text of each page of a PDF, in page order. */
async function pageTexts(path: string): Promise<string[]> {
  const pdf = await getDocumentProxy(new Uint8Array(readFileSync(path)));
  return (await extractText(pdf, { mergePages: false })).text.map((page) => page.replace(/\s+/g, " "));
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const count = (text: string, word: string) => text.match(new RegExp(`\\b${word}\\b`, "g"))?.length ?? 0;
const rgbOf = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const near = (a: number[], b: number[], by: number) => a.every((v, i) => Math.abs(v - b[i]!) <= by);
const PAPER_TOLERANCE = 2;

// The decision tree of the spike (spike/pptx/diagrams/decision.mmd): 7 nodes, 6 lines, 4 line labels.
const NODES = ["Pilot request", "Fits the roadmap?", "Budget this quarter?", "Park in backlog", "Run a four-week pilot", "Plan for next quarter", "Review with sponsors"];

describe("decision tree", () => {
  test(
    "the decision tree of the spike builds in Gulf on a page: all 7 node texts and all 4 line labels are in the PDF text, in reading order",
    async () => {
      const source = fixtureSource("spike-page");
      const run = folio("build", source);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const text = await pdfText(join(workDir, "spike-page", "spike-page.pdf"));
      for (const node of NODES) expect(text).toContain(node);
      expect(count(text, "yes")).toBe(2);
      expect(count(text, "no")).toBe(2);
      // Reading order: each node, then the labels of the lines that leave it.
      expect(text).toContain("Pilot request Fits the roadmap? yes no Budget this quarter? yes no Park in backlog");
    },
    BUILD_TIMEOUT_MS,
  );

  /** The drawn nodes of the first flow diagram in a built HTML file: text, left and top of each box, in % of the diagram. */
  function drawnNodes(html: string): { text: string; left: number; top: number; width: number; middle: number }[] {
    return [...readFileSync(html, "utf8").matchAll(/<p class="flow-node" style="left: ([\d.]+)%; top: ([\d.]+)%; width: ([\d.]+)%; height: ([\d.]+)%;[^"]*"[^>]*>(.*?)<\/p>/g)].map((m) => ({ left: Number(m[1]), top: Number(m[2]), width: Number(m[3]), middle: Number(m[2]) + Number(m[4]) / 2, text: m[5]!.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() }));
  }

  test(
    "a question chain (D89) draws its questions down one column and each outcome in a column to the right, in rows of equal height",
    () => {
      const source = fixtureSource("spike-page");
      expect(folio("build", source).exitCode).toBe(0);
      const nodes = drawnNodes(join(workDir, "spike-page", "spike-page.html"));
      const at = (text: string) => nodes.find((node) => node.text === text)!;
      expect(nodes.map((node) => node.text)).toEqual(NODES);
      // The spine: start, the two questions, the step and the last outcome share the left column.
      const spine = ["Pilot request", "Fits the roadmap?", "Budget this quarter?", "Run a four-week pilot", "Review with sponsors"].map(at);
      for (const node of spine) expect(node.left).toBe(0);
      // Rows of equal height, the nodes centred in them.
      for (const [i, node] of spine.entries()) expect(node.middle).toBeCloseTo(spine[0]!.middle + i * (spine[1]!.middle - spine[0]!.middle), 2);
      // Each side outcome sits in the right column, on the row of its question.
      for (const [outcome, question] of [["Park in backlog", "Fits the roadmap?"], ["Plan for next quarter", "Budget this quarter?"]] as const) {
        expect(at(outcome).left).toBeGreaterThan(50);
        expect(at(outcome).left + at(outcome).width).toBeCloseTo(100, 2);
        expect(at(outcome).left).toBe(at("Park in backlog").left);
        expect(at(outcome).middle).toBeCloseTo(at(question).middle, 2);
      }
      // Column ratios 1.25 / 0.5 / 1 (DESIGN.md "Diagram rules"): the right column is 1 / 2.75 of the diagram.
      expect(at("Park in backlog").width).toBeCloseTo(100 / 2.75, 1);
      expect(at("Fits the roadmap?").width).toBeCloseTo(125 / 2.75, 1);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a tree that is not a question chain keeps Pele's places: two questions that both continue sit side by side on one rank",
    () => {
      const source = fixtureSource("branching");
      expect(folio("build", source).exitCode).toBe(0);
      const nodes = drawnNodes(join(workDir, "branching", "branching.html"));
      const at = (text: string) => nodes.find((node) => node.text === text)!;
      expect(at("Budget this quarter?").middle).toBeCloseTo(at("Low risk?").middle, 2);
      expect(at("Budget this quarter?").left).not.toBe(at("Low risk?").left);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "the drawn tree fills its slide region in width or in height, to the nearest pixel of the page image, centred in the other",
    () => {
      const source = fixtureSource("deck");
      expect(folio("build", source).exitCode).toBe(0);
      const image = decodePng(join(workDir, "deck", "deck-page-1.png"));
      const scale = image.width / STAGE_WIDTH;
      const region = SLIDE_LAYOUTS.statement.regions.statement.box;
      const paper = rgbOf((JSON.parse(readFileSync(gulfStyle, "utf8")) as { roles: Record<string, string> }).roles.paper!);
      const pixel = (x: number, y: number) => [0, 1, 2].map((c) => image.rgba[(y * image.width + x) * 4 + c]!);
      let [minX, maxX, minY, maxY] = [image.width, -1, image.height, -1];
      for (let y = 0; y < image.height; y++) {
        for (let x = 0; x < image.width; x++) {
          if (near(pixel(x, y), paper, PAPER_TOLERANCE)) continue;
          [minX, maxX, minY, maxY] = [Math.min(minX, x), Math.max(maxX, x), Math.min(minY, y), Math.max(maxY, y)];
        }
      }
      // The region's edges in the page image, to the nearest pixel. The page image is scaled down from the PDF, so an edge can tint the pixel next to it: one pixel either way is the same edge.
      const [left, right, top, bottom] = [region.x, region.x + region.width, region.y, region.y + region.height].map((v) => Math.round(v * scale)) as [number, number, number, number];
      const fillsWidth = Math.abs(minX - left) <= 1 && Math.abs(maxX + 1 - right) <= 1;
      const fillsHeight = Math.abs(minY - top) <= 1 && Math.abs(maxY + 1 - bottom) <= 1;
      expect(fillsWidth || fillsHeight).toBe(true);
      // Inside the region, and centred on the axis it does not fill.
      expect(minX).toBeGreaterThanOrEqual(left - 1);
      expect(maxX + 1).toBeLessThanOrEqual(right + 1);
      expect(minY).toBeGreaterThanOrEqual(top - 1);
      expect(maxY + 1).toBeLessThanOrEqual(bottom + 1);
      expect(Math.abs(minX - left - (right - maxX - 1))).toBeLessThanOrEqual(2);
      expect(Math.abs(minY - top - (bottom - maxY - 1))).toBeLessThanOrEqual(2);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "two decision trees in one report both draw, each with all of its texts",
    async () => {
      const source = fixtureSource("report");
      const run = folio("build", source);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const text = await pdfText(join(workDir, "report", "report.pdf"));
      for (const words of ["Pilot request Fits the roadmap? yes no Budget this quarter? Park in backlog", "Run the pilot Review with sponsors keep stop Plan the roll-out Write the close note"]) expect(text).toContain(words);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a tree too large for the smallest type role fails the diagram text check, located at its block (D66)",
    () => {
      const source = fixtureSource("too-wide");
      const run = folio("build", source);
      expect(run.exitCode).toBe(1);
      expect(run.stderr).toMatch(new RegExp(`^folio: build check "diagram text" failed: ${escape(source)}:${lineOf("too-wide", "\`\`\`decision-tree")}: component "decision-tree": text "[^"]+" is [\\d.]+ px, smaller than the smallest type role "label"`));
      expect(existsSync(join(workDir, "too-wide"))).toBe(false);
    },
    BUILD_TIMEOUT_MS,
  );

  const sourceErrors = [
    { name: "syntax-error", marker: "roadmap -->|yes| -->", reason: "Pele cannot read the flow source: Expecting 'NODE_STRING', got 'LINK'" },
    { name: "end-node", marker: "-->|no| end", reason: '"end" is a reserved word in a flow source and cannot name a node (D37); use another name, such as "done"' },
    { name: "diamond", marker: "roadmap{", reason: 'node "roadmap" has a shape that folio does not draw; write it as roadmap(text) or roadmap[text] (D37: rounded nodes, no diamonds)' },
    // Pele reads each of these; folio cannot draw them, so each fails at its own line with its own reason, never as a change in Pele's result.
    { name: "subgraph", marker: "subgraph review", reason: 'a subgraph ("review") is not drawn in a decision tree, and its title would be lost; remove the subgraph lines and join its nodes to the tree' },
    { name: "subgraph-line", marker: "subgraph review", reason: 'a subgraph ("review") is not drawn in a decision tree, and its title would be lost; remove the subgraph lines and join its nodes to the tree' },
    { name: "single-node", marker: "flowchart TD", reason: "a decision tree needs at least one line between two nodes, such as a(Question?) -->|Yes| b[Step]" },
    { name: "empty-flow", marker: "flowchart TD", reason: "the flow source holds no node; add the lines of the tree under this line" },
    { name: "click", marker: "click roadmap", reason: '"click" is not supported in a decision tree: a page and a slide cannot follow it; remove the line' },
    { name: "two-starts", marker: "idea(Team idea)", reason: 'a decision tree has one start, the first node with no line in ("request"); node "idea" has no line in too; give it a line in or remove it' },
    // D100: only the line types folio draws; every other Mermaid line fails at its own line and names the line types folio draws.
    { name: "two-way-line", marker: "roadmap <-->", reason: "the line from \"roadmap\" to \"budget\" has an arrow at both ends; folio draws only \"-->\" (a line with an arrow) and \"---\" (a line with no arrow) in a decision tree (D100); write roadmap --> budget" },
    { name: "cross-line", marker: "roadmap --x", reason: "the line from \"roadmap\" to \"backlog\" ends in a cross; folio draws only \"-->\" (a line with an arrow) and \"---\" (a line with no arrow) in a decision tree (D100); write roadmap --> backlog" },
    { name: "circle-line", marker: "roadmap --o", reason: "the line from \"roadmap\" to \"backlog\" ends in a circle; folio draws only \"-->\" (a line with an arrow) and \"---\" (a line with no arrow) in a decision tree (D100); write roadmap --> backlog" },
    { name: "cross-both-line", marker: "roadmap x--x", reason: "the line from \"roadmap\" to \"backlog\" has a cross at both ends; folio draws only \"-->\" (a line with an arrow) and \"---\" (a line with no arrow) in a decision tree (D100); write roadmap --> backlog" },
    { name: "dotted-line", marker: "roadmap -.->", reason: "the line from \"roadmap\" to \"backlog\" is dotted; folio draws only \"-->\" (a line with an arrow) and \"---\" (a line with no arrow) in a decision tree (D100); write roadmap --> backlog" },
    { name: "thick-line", marker: "roadmap ==>", reason: "the line from \"roadmap\" to \"backlog\" is thick; folio draws only \"-->\" (a line with an arrow) and \"---\" (a line with no arrow) in a decision tree (D100); write roadmap --> backlog" },
    { name: "front-matter", marker: "roadmap -->|yes| -->", reason: "Pele cannot read the flow source: Expecting 'NODE_STRING', got 'LINK'" },
  ];

  test(
    "a --- line draws in the HTML with no arrowhead, and each --> line keeps its arrowhead at its end (D100)",
    () => {
      const source = fixtureSource("open-line");
      const run = folio("build", source);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const html = readFileSync(join(workDir, "open-line", "open-line.html"), "utf8");
      const svg = html.match(/<svg class="flow-lines" viewBox="0 0 ([\d.]+) ([\d.]+)"[^>]*>(.*?)<\/svg>/)!;
      const [width, height] = [Number(svg[1]), Number(svg[2])];
      // The end of each line path, in percent of the stage, as the arrowheads are placed.
      const ends = [...svg[3]!.matchAll(/<path d="([^"]+)"/g)].map((m) => {
        const last = [...m[1]!.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].at(-1)!;
        return { x: (100 * Number(last[1])) / width, y: (100 * Number(last[2])) / height };
      });
      const arrows = [...html.matchAll(/<span class="flow-arrow"[^>]*style="left: ([\d.]+)%; top: ([\d.]+)%;/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]) }));
      // Three lines are drawn; only the two --> lines have an arrowhead.
      expect(ends.length).toBe(3);
      expect(arrows.length).toBe(2);
      // An arrowhead sits near the end of its line (the line stops inside the arrowhead); the line with none ends at "Park in backlog".
      const NEAR_PERCENT = 3;
      const bare = ends.filter((end) => !arrows.some((arrow) => Math.hypot(arrow.x - end.x, arrow.y - end.y) < NEAR_PERCENT));
      expect(bare.length).toBe(1);
      const backlog = drawnNodes(join(workDir, "open-line", "open-line.html")).find((node) => node.text === "Park in backlog")!;
      const end = bare[0]!;
      expect(end.x).toBeGreaterThanOrEqual(backlog.left - NEAR_PERCENT);
      expect(end.x).toBeLessThanOrEqual(backlog.left + backlog.width + NEAR_PERCENT);
      expect(end.y).toBeGreaterThanOrEqual(backlog.top - NEAR_PERCENT);
      expect(end.y).toBeLessThanOrEqual(backlog.middle);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "the word end in a line text and nodes named End or END draw: only a node named end is reserved (D37)",
    async () => {
      const source = fixtureSource("end-words");
      const run = folio("build", source);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const text = await pdfText(join(workDir, "end-words", "end-words.pdf"));
      for (const words of ["the end of intake", "Run to the end", "Park in backlog"]) expect(text).toContain(words);
    },
    BUILD_TIMEOUT_MS,
  );
  for (const { name, marker, reason } of sourceErrors) {
    test(
      `a flow source that is refused fails with its file and the line at fault: ${name}`,
      () => {
        const source = fixtureSource(name);
        const run = folio("build", source);
        expect(run.exitCode).toBe(1);
        expect(run.stderr).toStartWith(`folio: ${source}:${lineOf(name, marker)}: component "decision-tree", field "flow": ${reason}`);
        expect(existsSync(join(workDir, name))).toBe(false);
      },
      BUILD_TIMEOUT_MS,
    );
  }

  test(
    "the node fill in the page image is the style's card value: a style with another card value gives another node fill",
    () => {
      // Only the card role differs between the two styles, so the pixels that differ between the two page images are where the card is drawn.
      const builds = [gulfStyle, join(styleFixtures, "gulf-card", "style.json")].map((style, i) => {
        const source = join(workDir, `card-${i}.md`);
        copyFileSync(join(fixtures, "deck-branching.md"), source);
        expect(folio("build", source, "--style", style).exitCode).toBe(0);
        const card = (JSON.parse(readFileSync(style, "utf8")) as { roles: Record<string, string> }).roles.card!;
        return { card, image: decodePng(join(workDir, `card-${i}`, `card-${i}-page-1.png`)) };
      });
      const [gulf, other] = builds as [(typeof builds)[0], (typeof builds)[0]];
      expect(other.card).not.toBe(gulf.card);
      const hex = (rgba: Buffer, at: number) => "#" + [0, 1, 2].map((c) => rgba[at + c]!.toString(16).padStart(2, "0")).join("");
      const counts = [new Map<string, number>(), new Map<string, number>()];
      let differing = 0;
      for (let at = 0; at < gulf.image.rgba.length; at += 4) {
        if (gulf.image.rgba.readUInt32BE(at) === other.image.rgba.readUInt32BE(at)) continue;
        differing++;
        for (const [i, { image }] of builds.entries()) counts[i]!.set(hex(image.rgba, at), (counts[i]!.get(hex(image.rgba, at)) ?? 0) + 1);
      }
      // The three white nodes of the branching tree cover far more than 1% of the slide.
      expect(differing).toBeGreaterThan((gulf.image.width * gulf.image.height) / 100);
      const commonest = (count: Map<string, number>) => [...count.entries()].sort((a, b) => b[1] - a[1])[0]![0];
      expect(commonest(counts[0]!)).toBe(gulf.card.toLowerCase());
      expect(commonest(counts[1]!)).toBe(other.card.toLowerCase());
    },
    2 * BUILD_TIMEOUT_MS,
  );

  test(
    "node text that runs past its own node fails the overflow check, located at its block (#60 box fit)",
    () => {
      // The fixture style keeps Gulf but tracks the heading role wide; Pele sized the nodes for untracked text.
      const source = join(workDir, "report-wide-heading.md");
      copyFileSync(join(fixtures, "report.md"), source);
      const run = folio("build", source, "--style", join(styleFixtures, "gulf-wide-heading", "style.json"));
      expect(run.exitCode).toBe(1);
      expect(run.stderr).toMatch(new RegExp(`^folio: build check "overflow" failed: ${escape(source)}:${lineOf("report", "\`\`\`decision-tree")}: component "decision-tree": text "Fits the roadmap\\?" runs [\\d.]+ mm past the padding of its box`, "m"));
      expect(existsSync(join(workDir, "report-wide-heading"))).toBe(false);
    },
    BUILD_TIMEOUT_MS,
  );

  // T5: the look of styles/gulf/DESIGN.md "Diagram rules" (D74), in a slide region, on a page and in the worst case (long node text, many nodes, a wide LR tree).
  test("the spike decision tree in a Gulf slide region equals its stored reference image", () => expectReferenceImages("decision-tree/deck", "decision-tree-deck-gulf"), BUILD_TIMEOUT_MS);
  test("a tree that is not a chain in a Gulf slide region equals its stored reference image", () => expectReferenceImages("decision-tree/deck-branching", "decision-tree-deck-branching-gulf"), BUILD_TIMEOUT_MS);
  test("the spike question chain on a Gulf page equals its stored reference image", () => expectReferenceImages("decision-tree/spike-page", "decision-tree-spike-page-gulf"), BUILD_TIMEOUT_MS);

  test(
    "the decision tree of the spike builds in Gulf on a statement slide: all 7 node texts and all 4 line labels are in the PDF text, in reading order, and the question chain keeps Pele's places there (D90)",
    async () => {
      const source = fixtureSource("deck");
      const run = folio("build", source);
      // #44: the PowerPoint file holds the tree as native shapes, so the build gives no plain-text notice.
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      expect(existsSync(join(workDir, "deck", "deck.pptx"))).toBe(true);
      const text = await pdfText(join(workDir, "deck", "deck.pdf"));
      for (const node of NODES) expect(text).toContain(node);
      expect(count(text, "yes")).toBe(2);
      expect(count(text, "no")).toBe(2);
      expect(text).toContain("Pilot request Fits the roadmap? yes no Budget this quarter? yes no Park in backlog");
      // Pele's LR places: the start and the first question sit side by side on one row, not down a column.
      const nodes = drawnNodes(join(workDir, "deck", "deck.html"));
      const at = (name: string) => nodes.find((node) => node.text === name)!;
      expect(at("Fits the roadmap?").left).toBeGreaterThan(at("Pilot request").left + at("Pilot request").width);
      expect(at("Fits the roadmap?").middle).toBeCloseTo(at("Pilot request").middle, 2);
    },
    BUILD_TIMEOUT_MS,
  );
  test("two decision trees on a Gulf report page equal their stored reference image", () => expectReferenceImages("decision-tree/report", "decision-tree-report-gulf"), BUILD_TIMEOUT_MS);
  test("the worst-case decision tree in Gulf equals its stored reference image", () => expectReferenceImages("decision-tree/worst-case", "decision-tree-worst-case-gulf"), BUILD_TIMEOUT_MS);

  // D129 (#119): a tree on a page fits the page content height, its node text shrinking down to the smallest type role.
  // The fixtures hold a question chain of 10 questions: at the heading role it is taller than the A4 content height (267 mm in Gulf), at the label role it is shorter.
  const TALL_NODES = ["Access request", "Is the requester known?", "Is the review date set?", "Grant the access", ...Array.from({ length: 10 }, (_, i) => `Stop and log reason ${i + 1}`)];
  const TALL_LABELS = 10;

  /** The pages of a built PDF that hold any text of the tall tree, and their texts. */
  async function treePages(pdf: string): Promise<string[]> {
    return (await pageTexts(pdf)).filter((page) => TALL_NODES.some((node) => page.includes(node)));
  }

  for (const name of ["tall", "tall-card"]) {
    test(
      `a tree taller than the page at its natural size shrinks to fit the page height: every node text and line label sits on one page (D129, ${name})`,
      async () => {
        const source = fixtureSource(name);
        const run = folio("build", source);
        // The diagram text check (D66) passes: no node text falls under the smallest type role.
        expect(run.stderr).toBe("");
        expect(run.exitCode).toBe(0);
        const pdf = join(workDir, name, `${name}.pdf`);
        const pages = await treePages(pdf);
        expect(pages.length).toBe(1);
        // The heading page and the tree page: a card around the tree fits the page with it, so no page holds an empty part of the card.
        expect((await pageTexts(pdf)).length).toBe(2);
        const [page] = pages as [string];
        for (const node of TALL_NODES) expect(page).toContain(node);
        expect(count(page, "yes")).toBe(TALL_LABELS);
        expect(count(page, "no")).toBe(TALL_LABELS);
      },
      BUILD_TIMEOUT_MS,
    );
  }

  test(
    "a tree in a card with a label, a heading and text fits the room they leave on one page: the card is not split (D129, card case)",
    async () => {
      const source = fixtureSource("procedure-card");
      const run = folio("build", source);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const pages = await pageTexts(join(workDir, "procedure-card", "procedure-card.pdf"));
      // The opening page and one card page: no page holds only the head of the card.
      expect(pages.length).toBe(2);
      const card = pages[1]!;
      for (const words of ["Procedure 2 of 5", "Password and MFA reset", "keep the evidence of each check", "Receive reset request", "Reset password", "Send acknowledgement and keep evidence"]) expect(card).toContain(words);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a tree in a card that cannot fit the room the card's other content leaves, even at the smallest type role, fails at its flow line (D129, card case)",
    () => {
      const source = join(workDir, "procedure-card-too-tall.md");
      const tall = readFileSync(join(fixtures, "too-tall.md"), "utf8");
      const tree = tall.slice(tall.indexOf("```decision-tree"));
      const head = readFileSync(join(fixtures, "procedure-card.md"), "utf8");
      const text = head.slice(0, head.indexOf("```decision-tree")) + tree + ":::\n";
      writeFileSync(source, text);
      const flowLine = text.split("\n").findIndex((line) => line.startsWith("flow: |")) + 1;
      const run = folio("build", source);
      expect(run.exitCode).toBe(1);
      expect(run.stderr).toMatch(new RegExp(`^folio: build check "diagram height" failed: ${escape(source)}:${flowLine}: component "decision-tree": the diagram needs [\\d.]+ mm of height with its text at the smallest type role "label", and the page has room for [\\d.]+ mm; cut nodes or lines`, "m"));
      const room = Number(run.stderr.match(/room for ([\d.]+) mm/)![1]);
      // The room is the page content height (267 mm) less the card padding and the card's label, heading and text.
      expect(room).toBeLessThan(267 - 20);
      expect(existsSync(join(workDir, "procedure-card-too-tall"))).toBe(false);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "no node of the tall tree is cut by a page edge: only one page image shows the outcome fill",
    () => {
      const source = fixtureSource("tall");
      expect(folio("build", source).exitCode).toBe(0);
      const tile = rgbOf((JSON.parse(readFileSync(gulfStyle, "utf8")) as { roles: Record<string, string> }).roles.tile!);
      const withTile = readdirSync(join(workDir, "tall"))
        .filter((file) => file.endsWith(".png"))
        .filter((file) => {
          const image = decodePng(join(workDir, "tall", file));
          for (let at = 0; at < image.rgba.length; at += 4) if (near([image.rgba[at]!, image.rgba[at + 1]!, image.rgba[at + 2]!], tile, PAPER_TOLERANCE)) return true;
          return false;
        });
      expect(withTile.length).toBe(1);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a tree too tall for the page even at the smallest type role fails at the line of its flow field, with the needed and the available height in mm (D129)",
    () => {
      const source = fixtureSource("too-tall");
      const run = folio("build", source);
      expect(run.exitCode).toBe(1);
      expect(run.stderr).toMatch(new RegExp(`^folio: build check "diagram height" failed: ${escape(source)}:${lineOf("too-tall", "flow: |")}: component "decision-tree": the diagram needs ([\\d.]+) mm of height with its text at the smallest type role "label", and the page has room for 267\\.0 mm; cut nodes or lines so that it fits on one page`, "m"));
      const needed = Number(run.stderr.match(/needs ([\d.]+) mm/)![1]);
      expect(needed).toBeGreaterThan(267);
      expect(existsSync(join(workDir, "too-tall"))).toBe(false);
    },
    BUILD_TIMEOUT_MS,
  );
  test("the tall tree on a Gulf page equals its stored reference image", () => expectReferenceImages("decision-tree/tall", "decision-tree-tall-gulf"), BUILD_TIMEOUT_MS);

  test("folio describe documents the decision tree: its flow field, the rules of the source and an example", () => {
    const run = folio("describe", "decision-tree");
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toContain("form: fenced block");
    expect(run.stdout).toContain("flow: text, required");
    expect(run.stdout).toContain('"end" cannot name a node');
    expect(run.stdout).toContain("flowchart LR");
    expect(run.stdout).toContain("on a page the tree also fits the page height");
  });
});
