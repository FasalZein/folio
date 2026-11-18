// T1: the command is the test seam. This test runs `folio build` as a
// subprocess on a deck source. How often a font file is read is not in any
// output, so the subprocess starts with a preload (tests/count-font-reads.ts)
// that counts the font file reads through node:fs and the opentype.js parses,
// and writes the counts to a file. The build's own code is not changed.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const repo = join(import.meta.dir, "..");
const cli = join(repo, "src", "cli.ts");
const preload = join(import.meta.dir, "count-font-reads.ts");
const gulf = join(repo, "styles", "gulf");
const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load

let workDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-font-reads-"));
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

test(
  "D127: one deck build reads each font file of its style once and parses each embedded font once",
  () => {
    const source = join(workDir, "font-reads.md");
    copyFileSync(join(import.meta.dir, "fixtures", "deck", "font-reads.md"), source);
    const counts = join(workDir, "counts.json");
    const run = Bun.spawnSync(["bun", "--preload", preload, cli, "build", source], { stdout: "pipe", stderr: "pipe", env: { ...process.env, FOLIO_FONT_READS: counts } });
    expect(run.stderr.toString()).toBe("");
    expect(run.exitCode).toBe(0);

    const fonts = (JSON.parse(readFileSync(join(gulf, "style.json"), "utf8")) as { fonts: { file: string }[] }).fonts.map((font) => resolve(gulf, font.file));
    const { reads, parses } = JSON.parse(readFileSync(counts, "utf8")) as { reads: Record<string, number>; parses: number[] };
    // The deck embeds both Gulf files (upright and italic) and measures text with them.
    expect(reads).toEqual(Object.fromEntries(fonts.map((font) => [font, 1])));
    expect([...parses].sort()).toEqual(fonts.map((font) => statSync(font).size).sort());
  },
  BUILD_TIMEOUT_MS,
);
