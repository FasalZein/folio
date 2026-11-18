// T1: the command is the test seam. Each test runs `folio build` as a
// subprocess on a fixture source and inspects only the outputs.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractText, getDocumentProxy, getResolvedPDFJS } from "unpdf";

const repoRoot = join(import.meta.dir, "..");
const cli = join(repoRoot, "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures");

// ISO 216 A4 is 210 x 297 mm; at 72 pt per inch that is 595.28 x 841.89 pt.
const A4_WIDTH_PT = (210 / 25.4) * 72;
const A4_HEIGHT_PT = (297 / 25.4) * 72;
// Chrome rounds the page box: Chrome 158 writes A4 as 594.96 x 841.92 pt.
const SIZE_TOLERANCE_PT = 1;

const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load

const gulfStyleFile = join(repoRoot, "styles", "gulf", "style.json");
const fixtureStyleDir = join(fixtures, "styles", "harbour");

function folio(...args: string[]) {
  const run = Bun.spawnSync(["bun", cli, ...args], { stdout: "pipe", stderr: "pipe" });
  return { exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
}

function readJson(path: string) {
  return JSON.parse(readFileSync(path, "utf8"));
}

/** Copies plain.md into the work folder under a new name and returns its path. */
function plainSource(name: string): string {
  const source = join(workDir, `${name}.md`);
  copyFileSync(join(fixtures, "plain.md"), source);
  return source;
}

/**
 * Names of the fonts embedded in a PDF, without the subset prefix. Chrome
 * writes font dictionaries uncompressed, with the PostScript name after
 * /BaseFont (TrueType fonts) or /FontName (Type3 fonts, used for variable fonts).
 */
function embeddedFontNames(pdfPath: string): string[] {
  const raw = readFileSync(pdfPath).toString("latin1");
  const names = [...raw.matchAll(/\/(?:BaseFont|FontName)\s*\/(?:[A-Z]{6}\+)?([A-Za-z0-9_-]+)/g)].map((m) => m[1] ?? "");
  return [...new Set(names)];
}

/** Every fill colour that the pages of a PDF set, as lower-case #rrggbb. */
async function fillColours(pdfPath: string): Promise<Set<string>> {
  const { OPS } = await getResolvedPDFJS();
  const pdf = await getDocumentProxy(new Uint8Array(readFileSync(pdfPath)));
  const colours = new Set<string>();
  for (let n = 1; n <= pdf.numPages; n++) {
    const ops = await (await pdf.getPage(n)).getOperatorList();
    ops.fnArray.forEach((fn, i) => {
      if (fn === OPS.setFillRGBColor) colours.add(String(ops.argsArray[i]?.[0]).toLowerCase());
    });
  }
  return colours;
}

/** A PostScript font name has no spaces: "Hanken Grotesk" is "HankenGrotesk-...". */
function postScriptPrefix(family: string): string {
  return family.replaceAll(" ", "");
}

const NAME_TOO_SHORT = 'a damaged font file: its table "name" is too short';

/** A copy of a font file whose table directory gives the name table the length that length(number of name records) returns. */
function withNameTableLength(font: Buffer, length: (records: number) => number): Buffer {
  const copy = Buffer.from(font);
  // OpenType spec, "Organization of an OpenType font": a 12-byte header, then 16-byte table records (tag, checksum, offset, length).
  for (let i = 0; i < copy.readUInt16BE(4); i++) {
    const record = 12 + 16 * i;
    if (copy.toString("latin1", record, record + 4) !== "name") continue;
    copy.writeUInt32BE(length(copy.readUInt16BE(copy.readUInt32BE(record + 8) + 2)), record + 12);
  }
  return copy;
}

/** Copies the fixture style to the work folder, changes its data, and returns the copy's folder. */
function brokenStyle(name: string, change: (style: { roles: Record<string, unknown>; fonts: { file: string }[]; variants: Record<string, unknown> }, dir: string) => void): string {
  const dir = join(workDir, "styles", name);
  cpSync(fixtureStyleDir, dir, { recursive: true });
  const style = readJson(join(dir, "style.json"));
  change(style, dir);
  writeFileSync(join(dir, "style.json"), JSON.stringify(style, null, 2));
  return dir;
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

  test(
    "uses the style the front matter names, Gulf: Hanken Grotesk embedded, ink and paper from DESIGN.md",
    async () => {
      const run = folio("build", plainSource("gulf"));
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const pdfPath = join(workDir, "gulf", "gulf.pdf");

      // D32 and DESIGN.md: Gulf is Hanken Grotesk. No other font may reach the PDF.
      const fonts = embeddedFontNames(pdfPath);
      expect(fonts.length).toBeGreaterThan(0);
      for (const font of fonts) expect(font.startsWith("HankenGrotesk")).toBe(true);

      // DESIGN.md Tokens: ink #172024; paper #f3f4f5 (the open grey paper value).
      const colours = await fillColours(pdfPath);
      expect(colours).toContain("#172024");
      expect(colours).toContain("#f3f4f5");
      const gulf = readJson(gulfStyleFile);
      expect(gulf.roles.ink).toBe("#172024");
      expect(gulf.roles.paper).toBe("#f3f4f5");
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a second style file from --style overrides the front matter style: the font and the role colours change with no code change",
    async () => {
      const gulf = readJson(gulfStyleFile);
      const fixture = readJson(join(fixtureStyleDir, "style.json"));
      expect(fixture.roles.ink).not.toBe(gulf.roles.ink);
      expect(fixture.roles.body.family).not.toBe(gulf.roles.body.family);

      const run = folio("build", plainSource("harbour"), "--style", fixtureStyleDir);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const pdfPath = join(workDir, "harbour", "harbour.pdf");

      const fonts = embeddedFontNames(pdfPath);
      expect(fonts.length).toBeGreaterThan(0);
      for (const font of fonts) expect(font.startsWith(postScriptPrefix(fixture.roles.body.family))).toBe(true);

      const colours = await fillColours(pdfPath);
      expect(colours).toContain(fixture.roles.ink);
      expect(colours).toContain(fixture.roles.paper);
      expect(colours).not.toContain(gulf.roles.ink);
    },
    BUILD_TIMEOUT_MS,
  );

  test("fails and names the role when a style file lacks a role", () => {
    const style = brokenStyle("missing-role", (s) => delete s.roles.accent);

    const run = folio("build", plainSource("missing-role"), "--style", style);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain("missing role: accent");
    expect(existsSync(join(workDir, "missing-role"))).toBe(false);
  });

  test("fails and names the key when a style file has an unknown key", () => {
    const style = brokenStyle("unknown-key", (s) => (s.roles.shadow = "#000000"));

    const run = folio("build", plainSource("unknown-key"), "--style", style);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain("unknown key: shadow");
    expect(existsSync(join(workDir, "unknown-key"))).toBe(false);
  });

  // #51: a page margin goes into the @page rule and the running header measures
  // it in the page, so it takes absolute units only. A type size in em would be
  // scaled twice on a slide (D73), so a type size takes rem but not em.
  const relativeLengths: { role: string; value: string; set: (roles: Record<string, unknown>) => void; message: string }[] = [
    { role: "page-margin-top", value: "2em", set: (r) => (r["page-margin-top"] = "2em"), message: 'page-margin-top must be a length in px, pt, mm, cm or in, got "2em"' },
    { role: "page-margin-left", value: "1.5rem", set: (r) => (r["page-margin-left"] = "1.5rem"), message: 'page-margin-left must be a length in px, pt, mm, cm or in, got "1.5rem"' },
    { role: "label.size", value: "0.75em", set: (r) => ((r.label as Record<string, unknown>).size = "0.75em"), message: 'label.size must be a length in px, pt, mm, cm, in or rem, got "0.75em"' },
  ];
  for (const { role, value, set, message } of relativeLengths) {
    test(`fails and names the style file, the role and the allowed units when ${role} is ${value}`, () => {
      const slug = `relative-${role.replace(".", "-")}`;
      const style = brokenStyle(slug, (s) => set(s.roles));

      const run = folio("build", plainSource(slug), "--style", style);

      expect(run.exitCode).toBe(1);
      expect(run.stderr).toBe(`folio: style file ${join(style, "style.json")}: ${message}\n`);
      expect(existsSync(join(workDir, slug))).toBe(false);
    });
  }

  // D31: a style carries TrueType or OpenType font files. Any other file fails
  // the style check with a message that names the style file and the font
  // entry, before anything is printed.
  const notFonts: { name: string; file: string; bytes?: (font: Buffer) => Uint8Array; reason: string }[] = [
    { name: "a text file", file: "fonts/OFL.txt", reason: "not a TrueType or OpenType font file" },
    // A WOFF2 file starts with the signature "wOF2" (W3C WOFF2, section 3).
    { name: "a WOFF2 web font", file: "fonts/web.woff2", bytes: () => Buffer.concat([Buffer.from("wOF2"), Buffer.alloc(44)]), reason: "a WOFF2 web font file" },
    { name: "a cut-short TrueType file", file: "fonts/cut.ttf", bytes: (font) => font.subarray(0, 64), reason: "damaged" },
    // The name table (OpenType spec, "name"): a 6-byte header, 12-byte name records, then their strings.
    { name: "a font whose name table is shorter than its header", file: "fonts/short-name.ttf", bytes: (font) => withNameTableLength(font, () => 2), reason: NAME_TOO_SHORT },
    { name: "a font whose name records run past its name table", file: "fonts/cut-records.ttf", bytes: (font) => withNameTableLength(font, () => 6), reason: NAME_TOO_SHORT },
    { name: "a font whose PostScript name runs past its name table", file: "fonts/cut-strings.ttf", bytes: (font) => withNameTableLength(font, (records) => 6 + 12 * records), reason: NAME_TOO_SHORT },
  ];
  for (const { name, file, bytes, reason } of notFonts) {
    test(`fails and names the style file and the font entry when a style font file is ${name}`, () => {
      const slug = name.replaceAll(" ", "-");
      const style = brokenStyle(slug, (s, dir) => {
        if (bytes !== undefined) writeFileSync(join(dir, file), bytes(readFileSync(join(dir, "fonts", "SpaceMono-Regular.ttf"))));
        s.fonts[0]!.file = file;
      });

      const run = folio("build", plainSource(slug), "--style", style);

      expect(run.exitCode).toBe(1);
      expect(run.stderr).toContain(`style file ${join(style, "style.json")}: fonts[0].file ${file}: `);
      expect(run.stderr).toContain(reason);
      expect(run.stderr).not.toContain("RangeError");
      expect(existsSync(join(workDir, slug))).toBe(false);
    });
  }

  test("fails before rendering and names the style file, the component and the allowed variants when a style names an unknown variant", () => {
    const style = brokenStyle("unknown-variant", (s) => {
      s.variants["stat-row"] = "boxed";
    });

    const run = folio("build", plainSource("unknown-variant"), "--style", style);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`style file ${join(style, "style.json")}: `);
    expect(run.stderr).toContain('component "stat-row"');
    expect(run.stderr).toContain('"boxed"');
    expect(run.stderr).toContain("allowed: plain, ruled, tiles");
    expect(existsSync(join(workDir, "unknown-variant"))).toBe(false);
  });

  test("fails and names the component when a style gives no variant for a component with more than one variant", () => {
    const style = brokenStyle("no-variant", (s) => {
      delete s.variants["stat-row"];
    });

    const run = folio("build", plainSource("no-variant"), "--style", style);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(`style file ${join(style, "style.json")}: `);
    expect(run.stderr).toContain('no variant for component "stat-row"');
    expect(existsSync(join(workDir, "no-variant"))).toBe(false);
  });

  // #52 (from the slice review of #25): the other variants checks of a style file (D26).
  const badVariants: { name: string; change: (variants: Record<string, unknown>, style: { variants: unknown }) => void; reason: string }[] = [
    { name: "variants-not-object", change: (_, s) => (s.variants = ["plain"]), reason: 'variants must be an object of component names to variant names, got ["plain"]' },
    { name: "variants-unknown-component", change: (v) => (v["stat-rows"] = "plain"), reason: "variants: unknown component: stat-rows (known: " },
    { name: "variant-not-string", change: (v) => (v["stat-row"] = 3), reason: 'variants: component "stat-row": unknown variant 3 (allowed: plain, ruled, tiles)' },
  ];
  for (const { name, change, reason } of badVariants) {
    test(`fails, names the style file and writes no output folder when a style's variants are wrong (${name})`, () => {
      const style = brokenStyle(name, (s) => change(s.variants, s as { variants: unknown }));

      const run = folio("build", plainSource(name), "--style", style);

      expect(run.exitCode).toBe(1);
      expect(run.stderr).toContain(`style file ${join(style, "style.json")}: ${reason}`);
      expect(existsSync(join(workDir, name))).toBe(false);
    });
  }

  test("exits non-zero with a clear message when the source does not exist", () => {
    const missing = join(workDir, "no-such-source.md");

    const run = folio("build", missing);

    expect(run.exitCode).not.toBe(0);
    expect(run.stderr).toContain(`source not found: ${missing}`);
    expect(existsSync(join(workDir, "no-such-source"))).toBe(false);
  });
});

// #77 (batch review D, P1): the output folder is named after the source (D59).
// A source named ..md or ...md gives the name "." or "..", which is the
// source's own folder or its parent; the build must refuse it before it
// renders or writes anything, or the output swap of #50 deletes that folder.
// Each case runs in its own fresh temporary folder that holds only proj/, so a
// build that ignores the guard can delete nothing outside that folder.
describe("a source whose name gives no output folder beside it", () => {
  const cases = [
    { file: "..md", name: ".", where: ["proj"] },
    // The source sits one folder down, so its parent folder is proj/.
    { file: "...md", name: "..", where: ["proj", "child"] },
  ];
  for (const { file, name, where } of cases) {
    test(
      `${file}: the build exits 1 with a located error, and the source, a sibling file and the parent folder stay`,
      () => {
        const outer = mkdtempSync(join(tmpdir(), "folio-dot-name-"));
        try {
          const proj = join(outer, "proj");
          const sourceDir = join(outer, ...where);
          mkdirSync(sourceDir, { recursive: true });
          writeFileSync(join(proj, "user-notes.txt"), "my notes");
          const source = join(sourceDir, file);
          copyFileSync(join(fixtures, "plain.md"), source);
          const text = readFileSync(source, "utf8");
          const before = readdirSync(proj, { recursive: true }).sort();

          const run = folio("build", source);

          expect(run.stderr).toBe(`folio: ${source}: the file name gives no output folder beside the source (D59): without its extension it is "${name}"; rename the source\n`);
          expect(run.exitCode).toBe(1);
          expect(readFileSync(source, "utf8")).toBe(text);
          expect(readFileSync(join(proj, "user-notes.txt"), "utf8")).toBe("my notes");
          expect(readdirSync(proj, { recursive: true }).sort()).toEqual(before);
          expect(readdirSync(outer)).toEqual(["proj"]);
        } finally {
          rmSync(outer, { recursive: true, force: true });
        }
      },
      BUILD_TIMEOUT_MS,
    );
  }
});

