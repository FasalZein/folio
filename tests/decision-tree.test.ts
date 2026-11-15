// T1: the command is the test seam. These tests run `folio build` and
// `folio describe` as subprocesses on decision tree fixtures (#34, D37, D66,
// D67) and inspect the PDF text, the page images, stderr, the exit code and
// the output folder. The shape check of Pele's result is in
// tests/flow-placement.test.ts: no source reaches it through the command.
// The fill test reads the statement region's box from src/slide-layouts.ts:
// the box is layout data (D13), and no build output prints it.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractText, getDocumentProxy } from "unpdf";
import { SLIDE_LAYOUTS } from "../src/slide-layouts";
import { decodePng, expectReferenceImages } from "./reference-image";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures", "decision-tree");
const gulfStyle = join(import.meta.dir, "..", "styles", "gulf", "style.json");
const styleFixtures = join(import.meta.dir, "fixtures", "styles");

const BUILD_TIMEOUT_MS = 60_000;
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

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const count = (text: string, word: string) => text.match(new RegExp(`\\b${word}\\b`, "g"))?.length ?? 0;
const rgbOf = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const near = (a: number[], b: number[], by: number) => a.every((v, i) => Math.abs(v - b[i]!) <= by);
const PAPER_TOLERANCE = 2;

// The decision tree of the spike (spike/pptx/diagrams/decision.mmd): 7 nodes, 6 lines, 4 line labels.
const NODES = ["Pilot request", "Fits the roadmap?", "Budget this quarter?", "Park in backlog", "Run a four-week pilot", "Plan for next quarter", "Review with sponsors"];

describe("decision tree", () => {
  test(
    "the decision tree of the spike builds in Gulf on a slide: all 7 node texts and all 4 line labels are in the PDF text, in reading order",
    async () => {
      const source = fixtureSource("deck");
      const run = folio("build", source);
      expect(run.stderr).toBe(`folio: ${source}:${lineOf("deck", "\`\`\`decision-tree")}: slide 1: region "statement": the PowerPoint file holds this decision-tree as plain text\n`);
      expect(run.exitCode).toBe(0);
      expect(existsSync(join(workDir, "deck", "deck.pptx"))).toBe(true);
      const text = await pdfText(join(workDir, "deck", "deck.pdf"));
      for (const node of NODES) expect(text).toContain(node);
      expect(count(text, "yes")).toBe(2);
      expect(count(text, "no")).toBe(2);
      // Reading order: each node, then the labels of the lines that leave it.
      expect(text).toContain("Pilot request Fits the roadmap? yes no Budget this quarter? yes no Park in backlog");
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "the drawn tree fills its slide region in width, to the nearest pixel of the page image",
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
      // The tree is wider than its region's shape, so it takes the whole width and less than the height, centred.
      expect(Math.abs(minX - region.x * scale)).toBeLessThanOrEqual(1);
      expect(Math.abs(maxX + 1 - (region.x + region.width) * scale)).toBeLessThanOrEqual(1);
      expect(minY).toBeGreaterThanOrEqual(Math.floor(region.y * scale));
      expect(maxY + 1).toBeLessThanOrEqual(Math.ceil((region.y + region.height) * scale));
      expect(Math.abs(minY - region.y * scale - ((region.y + region.height) * scale - maxY - 1))).toBeLessThanOrEqual(2);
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
  ];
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
        copyFileSync(join(fixtures, "deck.md"), source);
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
      // The three white nodes of the spike tree cover far more than 1% of the slide.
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
  test("the decision tree in a Gulf slide region equals its stored reference image", () => expectReferenceImages("decision-tree/deck", "decision-tree-deck-gulf"), BUILD_TIMEOUT_MS);
  test("two decision trees on a Gulf report page equal their stored reference image", () => expectReferenceImages("decision-tree/report", "decision-tree-report-gulf"), BUILD_TIMEOUT_MS);
  test("the worst-case decision tree in Gulf equals its stored reference image", () => expectReferenceImages("decision-tree/worst-case", "decision-tree-worst-case-gulf"), BUILD_TIMEOUT_MS);

  test("folio describe documents the decision tree: its flow field, the rules of the source and an example", () => {
    const run = folio("describe", "decision-tree");
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toContain("form: fenced block");
    expect(run.stdout).toContain("flow: text, required");
    expect(run.stdout).toContain('"end" cannot name a node');
    expect(run.stdout).toContain("flowchart LR");
  });
});
