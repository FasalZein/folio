// T1: the command is the test seam. These tests run `folio build` on report
// sources and inspect the exit code, stderr and the output folder: the
// contrast build check (T3, src/contrast.ts) measures the colour pairs that
// the printed page shows and fails the build on a pair under its WCAG 2.x
// threshold. Expected ratios come from the WCAG 2.x formula, worked out apart
// from folio, and from the table in styles/gulf/DESIGN.md.
//
// Two blocks run at the module seam, on purpose:
// - A build that passes prints no ratio, so no `folio build` output shows the
//   ratio of a passing pair such as Gulf's ink on paper (15.03). That block
//   reads the Gulf style file and calls the ratio function of the check.
// - No allowed source places text outside its parent box, or draws a box
//   behind text from a sibling: raw HTML is rejected (D15), and no component
//   on main positions text (the #32 timeline will, D80). That block loads
//   HTML pages into headless Chrome with loadDocument and runs the check's
//   measuring and problem functions on them, as the build does.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { chromium } from "playwright";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { contrastProblems, contrastRatio, measureShownColours } from "../src/contrast";
import { loadDocument } from "../src/offline-page";
import { loadStyle } from "../src/style";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures");
const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load

let workDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-contrast-"));
  // The fixture sources name their test styles as ../styles/<name>.
  cpSync(join(fixtures, "contrast"), join(workDir, "contrast"), { recursive: true });
  cpSync(join(fixtures, "styles"), join(workDir, "styles"), { recursive: true });
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

function build(name: string) {
  const source = join(workDir, "contrast", `${name}.md`);
  const run = Bun.spawnSync(["bun", cli, "build", source], { stdout: "pipe", stderr: "pipe" });
  return { exitCode: run.exitCode, stderr: run.stderr.toString(), outputDir: join(workDir, "contrast", name) };
}

/** The 1-based line of the fixture that holds the marker text. */
function lineOf(name: string, marker: string): number {
  const lines = readFileSync(join(fixtures, "contrast", `${name}.md`), "utf8").split("\n");
  const index = lines.findIndex((line) => line.includes(marker));
  if (index < 0) throw new Error(`marker not in fixture ${name}: ${marker}`);
  return index + 1;
}

/** The contrast problem lines of a failed build. */
const contrastLines = (stderr: string) => stderr.split("\n").filter((line) => line.includes('build check "contrast" failed'));

describe("contrast build check", () => {
  test(
    "muted text on the Gulf tint fails the build, naming both roles, the ratio and the threshold",
    () => {
      const run = build("muted-on-tile");
      expect(run.exitCode).toBe(1);
      // DESIGN.md: muted #59646a on tile #b4e4dc is 4.36:1. Ink on the tint (11.88:1) in the same card passes.
      expect(contrastLines(run.stderr)).toEqual([
        `folio: build check "contrast" failed: text in muted (#59646a) on tile (#b4e4dc) is 4.36:1, under 4.5:1 for small text (at line ${lineOf("muted-on-tile", "Muted words")}, component "card")`,
      ]);
      expect(existsSync(run.outputDir)).toBe(false);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "small text is held to 4.5:1 and large text (18pt, or 14pt bold) to 3:1",
    () => {
      // Style contrast-mid: ink #888888 on paper #ffffff is 3.54:1. The title
      // is 18pt and the heading 14pt at weight 700: both large text, so both
      // pass. The body (10pt) is small text and fails.
      const both = build("large-and-small");
      expect(both.exitCode).toBe(1);
      expect(contrastLines(both.stderr)).toEqual([
        `folio: build check "contrast" failed: text in ink (#888888) on paper (#ffffff) is 3.54:1, under 4.5:1 for small text (at line ${lineOf("large-and-small", "Small body text")})`,
      ]);

      const large = build("large-only");
      expect(large.stderr).toBe("");
      expect(large.exitCode).toBe(0);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "14pt text that is not bold is small text, held to 4.5:1",
    () => {
      // Style contrast-thin: as contrast-mid (3.54:1), with the 14pt heading at weight 400.
      const run = build("large-not-bold");
      expect(run.exitCode).toBe(1);
      expect(contrastLines(run.stderr)).toEqual([
        `folio: build check "contrast" failed: text in ink (#888888) on paper (#ffffff) is 3.54:1, under 4.5:1 for small text (at line ${lineOf("large-not-bold", "## Plain heading")})`,
      ]);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "large text under 3:1 fails the build",
    () => {
      // Style contrast-low: ink #a0a0a0 on paper #ffffff is 2.61:1, on an 18pt title.
      const run = build("large-low");
      expect(run.exitCode).toBe(1);
      expect(contrastLines(run.stderr)).toEqual([
        `folio: build check "contrast" failed: text in ink (#a0a0a0) on paper (#ffffff) is 2.61:1, under 3:1 for large text (at line ${lineOf("large-low", "# Lantern season")})`,
      ]);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "the chip endnote marker's number is held to 4.5:1 on its fill",
    () => {
      // Style contrast-chip (#111, D125): Harbour with the chip variant;
      // accent #c2410c on accent-tint #e8a07a is 2.40:1.
      const run = build("chip-low");
      expect(run.exitCode).toBe(1);
      expect(contrastLines(run.stderr)).toEqual([
        `folio: build check "contrast" failed: text in accent (#c2410c) on accent-tint (#e8a07a) is 2.40:1, under 4.5:1 for small text (at line ${lineOf("chip-low", "trimmed the wick")})`,
      ]);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a line that carries meaning in colour alone is held to 3:1 against the colours next to it",
    () => {
      // Style contrast-mark: the warning callout's border, status-caution
      // #d9b77a, is 1.56:1 on the callout's card #f6e7c8 and 1.80:1 on the
      // paper #fff8e7 outside it; the check names the lower one.
      const run = build("warning-mark");
      expect(run.exitCode).toBe(1);
      expect(contrastLines(run.stderr)).toEqual([
        `folio: build check "contrast" failed: mark in status-caution (#d9b77a) on card (#f6e7c8) is 1.56:1, under 3:1 for lines and marks that carry meaning (at line ${lineOf("warning-mark", ":::callout")}, component "callout")`,
      ]);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a line that carries meaning fails on the colour outside it when it passes on its own box",
    () => {
      // Style contrast-mark-outside: the warning border, status-caution
      // #8c8c8c, is 3.36:1 on the callout's card #ffffff and 2.55:1 on the
      // paper #e0e0e0 outside the callout.
      const run = build("warning-mark-outside");
      expect(run.exitCode).toBe(1);
      expect(contrastLines(run.stderr)).toEqual([
        `folio: build check "contrast" failed: mark in status-caution (#8c8c8c) on paper (#e0e0e0) is 2.55:1, under 3:1 for lines and marks that carry meaning (at line ${lineOf("warning-mark-outside", ":::callout")}, component "callout")`,
      ]);
    },
    BUILD_TIMEOUT_MS,
  );
});

describe("contrast is measured on what is painted behind the text", () => {
  const gulf = loadStyle("gulf");
  // Gulf values: paper #f3f4f5, card #ffffff, panel #0d4f5b, ink #172024.
  // Ink on the card is 16.55:1 (DESIGN.md); ink on the panel is 1.80:1 (WCAG formula).
  const page = (body: string) => `<!doctype html><html><head><style>
@page { size: 210mm 297mm; margin: 14mm; background: #f3f4f5; }
body { margin: 0; font-size: 10pt; color: #172024; }
.card { position: relative; background: #ffffff; padding: 20px; }
.panel { position: relative; width: 40px; height: 20px; background: #0d4f5b; }
.outside { position: absolute; left: 100%; top: 0; margin: 0 0 0 8px; white-space: nowrap; }
.behind { position: absolute; inset: 0; background: #0d4f5b; }
.over { position: relative; margin: 0; }
</style></head><body>${body}</body></html>`;

  async function problemsOf(body: string): Promise<string[]> {
    const browser = await chromium.launch();
    try {
      const tab = await browser.newPage();
      await loadDocument(tab, page(body));
      return contrastProblems(await measureShownColours(tab, "182mm"), gulf);
    } finally {
      await browser.close();
    }
  }

  test(
    "ink placed outside its panel box, on the white card, passes",
    async () => {
      // The #32 timeline pattern (D80): the name of a short pill sits just after the pill.
      expect(await problemsOf('<div class="card"><div class="panel"><p class="outside">Evening slots at North Bay</p></div></div>')).toEqual([]);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "ink over a panel that a positioned sibling draws fails",
    async () => {
      expect(await problemsOf('<div class="card"><div class="behind"></div><p class="over">Ink on a panel sibling</p></div>')).toEqual([
        "text in ink (#172024) on panel (#0d4f5b) is 1.80:1, under 4.5:1 for small text",
      ]);
    },
    BUILD_TIMEOUT_MS,
  );
});

describe("contrast ratio of the Gulf role pairs", () => {
  const roles = loadStyle("gulf").roles;
  // styles/gulf/DESIGN.md, "Measured contrast pairs (T3)".
  const table = [
    ["ink", "paper", "15.03"],
    ["ink", "card", "16.55"],
    ["ink", "tile", "11.88"],
    ["muted", "paper", "5.52"],
    ["muted", "card", "6.08"],
    ["panel-ink", "panel", "9.18"],
    ["panel-muted", "panel", "5.34"],
    ["muted", "tile", "4.36"],
  ] as const;
  test.each(table)("%s on %s is %s:1", (fg, bg, expected) => {
    expect(contrastRatio(String(roles[fg]), String(roles[bg])).toFixed(2)).toBe(expected);
  });
});
