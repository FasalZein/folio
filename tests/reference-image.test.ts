// Ticket #58 (T5): the reference image helper fails on a wrong page. T1:
// `folio build` runs as a subprocess on fixture sources and the test reads
// only the page images it writes; the helper is called directly because its
// failure message is the behaviour under test.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { buildSource, compareWithReference, decodePng, REFERENCE_DIR } from "./reference-image";

const fixtures = join(import.meta.dir, "fixtures");
const repository = join(import.meta.dir, "..");
const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load
const REFERENCE = "card-grid-five-cards-gulf";

let workDir: string;
beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-reference-test-"));
});
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

/** Writes text as a source in its own work folder and builds it. */
function build(name: string, text: string): string[] {
  const dir = join(workDir, name);
  mkdirSync(dir, { recursive: true });
  const source = join(dir, `${name}.md`);
  writeFileSync(source, text);
  return buildSource(source);
}

const fixture = (path: string) => readFileSync(join(fixtures, `${path}.md`), "utf8");

/** Parses "<fixture>: page <n>: <count> pixels differ from <stored>; difference image <path>". */
function parseFailure(message: string) {
  const match = /^(.+): page (\d+): (\d+) pixels differ from (.+); difference image (.+)$/.exec(message);
  if (match === null) throw new Error(`not a pixel failure: ${message}`);
  return { fixture: match[1], page: Number(match[2]), differing: Number(match[3]), diffImage: match[5] ?? "" };
}

describe("reference images", () => {
  test(
    "a stored image of another source fails with the fixture, the page, the differing pixel count and a difference image outside the repository",
    () => {
      const other = build("fits", fixture("one-pager/fits"));
      const storedDir = join(workDir, "stored");
      mkdirSync(storedDir, { recursive: true });
      copyFileSync(other[0] ?? "", join(storedDir, `${REFERENCE}-page-1.png`));
      const pages = build("five-cards", fixture("card-grid/five-cards"));

      const failures = compareWithReference("card-grid/five-cards", pages, REFERENCE, storedDir);
      expect(failures.length).toBe(1);
      const failure = parseFailure(failures[0] ?? "");
      expect(failure.fixture).toBe("card-grid/five-cards");
      expect(failure.page).toBe(1);
      expect(failure.differing).toBeGreaterThan(0);
      expect(existsSync(failure.diffImage)).toBe(true);
      expect(relative(repository, failure.diffImage).startsWith("..")).toBe(true);
      // The difference image has the page size and shows the differing pixels in red.
      const diff = decodePng(failure.diffImage);
      const page = decodePng(pages[0] ?? "");
      expect([diff.width, diff.height]).toEqual([page.width, page.height]);
      let red = 0;
      for (let y = 0; y < diff.height; y++) for (let x = 0; x < diff.width; x++) if (diff.rgb(x, y) === "#ff0000") red++;
      expect(red).toBe(failure.differing);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "the five-card grid without its span and fill attributes fails against the stored image",
    () => {
      const plain = fixture("card-grid/five-cards").replace(/ ?(span|fill)="[^"]*"/g, "").replaceAll(":::card{}", ":::card");
      expect(plain).not.toMatch(/span=|fill=/);
      const pages = build("plain-cards", plain);
      const failures = compareWithReference("card-grid/five-cards", pages, REFERENCE, REFERENCE_DIR);
      expect(failures.length).toBe(1);
      expect(parseFailure(failures[0] ?? "").differing).toBeGreaterThan(0);
    },
    BUILD_TIMEOUT_MS,
  );
});
