// T1: the command is the test seam. Each test runs `folio build` as a
// subprocess on a fixture source and inspects only the outputs.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractText, getDocumentProxy } from "unpdf";

const repoRoot = join(import.meta.dir, "..");
const cli = join(repoRoot, "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures");

// ISO 216 A4 is 210 x 297 mm; at 72 pt per inch that is 595.28 x 841.89 pt.
const A4_WIDTH_PT = (210 / 25.4) * 72;
const A4_HEIGHT_PT = (297 / 25.4) * 72;
// Chrome rounds the page box: Chrome 158 writes A4 as 594.96 x 841.92 pt.
const SIZE_TOLERANCE_PT = 1;

const BUILD_TIMEOUT_MS = 60_000;

function folio(...args: string[]) {
  const run = Bun.spawnSync(["bun", cli, ...args], { stdout: "pipe", stderr: "pipe" });
  return { exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
}

let workDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-test-"));
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

describe("folio build", () => {
  test(
    "prints a plain Markdown source to an A4 portrait PDF in an output folder beside the source",
    async () => {
      const source = join(workDir, "plain.md");
      copyFileSync(join(fixtures, "plain.md"), source);

      const run = folio("build", source);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);

      // D59: the output folder sits beside the source and is named after it.
      const pdfPath = join(workDir, "plain", "plain.pdf");
      expect(existsSync(pdfPath)).toBe(true);

      const pdf = await getDocumentProxy(new Uint8Array(readFileSync(pdfPath)));
      expect(pdf.numPages).toBeGreaterThan(0);
      for (let n = 1; n <= pdf.numPages; n++) {
        const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = (await pdf.getPage(n)).view;
        expect(Math.abs(x1 - x0 - A4_WIDTH_PT)).toBeLessThan(SIZE_TOLERANCE_PT);
        expect(Math.abs(y1 - y0 - A4_HEIGHT_PT)).toBeLessThan(SIZE_TOLERANCE_PT);
      }

      const { text } = await extractText(pdf, { mergePages: true });
      expect(text).toContain("Harbour Lantern Survey");
      expect(text).toContain("Findings");
      expect(text).toContain("The north lantern burns for nine hours.");
      expect(text).toContain("Order from the invented supplier.");
      expect(text).toContain("Refill the oil.");
    },
    BUILD_TIMEOUT_MS,
  );

  test("exits non-zero with a clear message when the source does not exist", () => {
    const missing = join(workDir, "no-such-source.md");

    const run = folio("build", missing);

    expect(run.exitCode).not.toBe(0);
    expect(run.stderr).toContain(`source not found: ${missing}`);
    expect(existsSync(join(workDir, "no-such-source"))).toBe(false);
  });
});
