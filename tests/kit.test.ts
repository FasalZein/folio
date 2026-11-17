// T1: the command is the test seam. These tests run `folio build` on report
// and deck sources whose front matter names a brand kit folder (D28, D115,
// D116) and inspect only the outputs: the page images, the PDF font list, the
// PowerPoint theme, and the exit code and stderr of a failed build. The kit is
// Larkspur, an invented kit in tests/fixtures/kits (D29, D36: no real company's
// brand is committed). The expected values come from its kit.json and from
// styles/gulf/style.json, not from folio.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { decodePng } from "./reference-image";

const repoRoot = join(import.meta.dir, "..");
const cli = join(repoRoot, "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures");
const kitFixture = join(fixtures, "kits", "larkspur");
const gulf = JSON.parse(readFileSync(join(repoRoot, "styles", "gulf", "style.json"), "utf8"));
const larkspur = JSON.parse(readFileSync(join(kitFixture, "kit.json"), "utf8"));
const BUILD_TIMEOUT_MS = 90_000;
/** The kit line of every source these tests write: the line after "style: gulf" (line 3). */
const KIT_LINE = 4;

let workDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-kit-"));
  // The report source names the kit by a relative path: ../kits/larkspur.
  cpSync(join(fixtures, "kits"), join(workDir, "kits"), { recursive: true });
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

function folio(...args: string[]) {
  const run = Bun.spawnSync(["bun", cli, ...args], { stdout: "pipe", stderr: "pipe" });
  return { exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
}

/**
 * Writes a copy of a fixture source into its own folder, with "kit: <kit>"
 * after the style line when kit is given, and returns the source path.
 */
function sourceWithKit(fixture: string, folder: string, kit: string | undefined): string {
  const dir = join(workDir, folder);
  mkdirSync(dir, { recursive: true });
  const text = readFileSync(join(fixtures, fixture), "utf8");
  const source = join(dir, "source.md");
  writeFileSync(source, kit === undefined ? text : text.replace("style: gulf\n", `style: gulf\nkit: ${kit}\n`));
  return source;
}

/** A copy of the Larkspur kit in the folder, with edit applied to its kit.json; returns the kit path relative to the folder. */
function kitCopy(folder: string, edit: (kit: Record<string, any>) => void = () => {}): string {
  const dir = join(workDir, folder, "kit");
  cpSync(kitFixture, dir, { recursive: true });
  const kit = structuredClone(larkspur);
  edit(kit);
  writeFileSync(join(dir, "kit.json"), JSON.stringify(kit, null, 2));
  return "kit";
}

/** Fonts in a PDF by PostScript name, without the subset prefix (/BaseFont for TrueType, /FontName for Type3). */
function embeddedFontNames(pdfPath: string): string[] {
  const raw = readFileSync(pdfPath).toString("latin1");
  return [...new Set([...raw.matchAll(/\/(?:BaseFont|FontName)\s*\/(?:[A-Z]{6}\+)?([A-Za-z0-9_-]+)/g)].map((m) => m[1] ?? ""))];
}

/** The colour of the top left pixel of each page image of a build: the paper. */
function paperOfPages(outDir: string): string[] {
  return readdirSync(outDir)
    .filter((file) => file.endsWith(".png"))
    .map((file) => {
      const { rgba } = decodePng(join(outDir, file));
      return "#" + [0, 1, 2].map((i) => (rgba[i] ?? 0).toString(16).padStart(2, "0")).join("");
    });
}

/** Builds a source and returns its output folder; the build must pass with no stderr but the plain text notices of a deck. */
function buildOk(source: string): string {
  const run = folio("build", source);
  expect(run.stderr.split("\n").filter((line) => line !== "" && !line.includes("holds this callout as plain text"))).toEqual([]);
  expect(run.exitCode).toBe(0);
  return source.replace(/\.md$/, "");
}

/** The colour slots and the heading and body fonts of the theme of a PowerPoint file. */
function themeOf(pptxPath: string) {
  const parts = unzipSync(new Uint8Array(readFileSync(pptxPath)));
  const theme = strFromU8(parts["ppt/theme/theme1.xml"]!);
  const slot = (name: string) => "#" + theme.match(new RegExp(`<a:${name}><a:srgbClr val="([0-9A-Fa-f]{6})"`))![1]!.toLowerCase();
  const font = (kind: string) => theme.match(new RegExp(`<a:${kind}><a:latin typeface="([^"]*)"`))![1]!;
  return { dk1: slot("dk1"), lt1: slot("lt1"), dk2: slot("dk2"), accent1: slot("accent1"), accent2: slot("accent2"), heading: font("majorFont"), body: font("minorFont") };
}

const KIT_FONT = larkspur.fonts[0].family.replaceAll(" ", "");
const GULF_FONT = gulf.roles.body.family.replaceAll(" ", "");

describe("a kit from a path (D28, D115, D116)", () => {
  test(
    "a report in Gulf with the kit shows the kit's paper and font; without it, Gulf's",
    () => {
      for (const [folder, kit, paper, font] of [
        ["report-kit", "../kits/larkspur", larkspur.colours.paper, KIT_FONT],
        ["report-gulf", undefined, gulf.roles.paper, GULF_FONT],
      ] as const) {
        const out = buildOk(sourceWithKit("plain.md", folder, kit));
        expect(paperOfPages(out)).toEqual([paper]);
        const fonts = embeddedFontNames(join(out, "source.pdf"));
        expect(fonts.length).toBeGreaterThan(0);
        for (const name of fonts) expect(name.startsWith(font)).toBe(true);
      }
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a deck in Gulf with the kit shows the kit's paper and font, and its PowerPoint theme takes the kit's colours and fonts (D41, D76)",
    () => {
      const out = buildOk(sourceWithKit("deck/three-slides.md", "deck-kit", kitCopy("deck-kit")));
      expect(new Set(paperOfPages(out))).toEqual(new Set([larkspur.colours.paper]));
      for (const name of embeddedFontNames(join(out, "source.pdf"))) expect(name.startsWith(KIT_FONT)).toBe(true);
      expect(themeOf(join(out, "source.pptx"))).toEqual({
        dk1: larkspur.colours.ink,
        lt1: larkspur.colours.paper,
        dk2: larkspur.colours.panel,
        accent1: larkspur.colours.accent,
        // The kit leaves tile out: the style's value stays.
        accent2: gulf.roles.tile,
        heading: larkspur.type.title.family,
        body: larkspur.type.body.family,
      });

      const plain = buildOk(sourceWithKit("deck/three-slides.md", "deck-gulf", undefined));
      expect(new Set(paperOfPages(plain))).toEqual(new Set([gulf.roles.paper]));
      for (const name of embeddedFontNames(join(plain, "source.pdf"))) expect(name.startsWith(GULF_FONT)).toBe(true);
      expect(themeOf(join(plain, "source.pptx"))).toMatchObject({ dk1: gulf.roles.ink, lt1: gulf.roles.paper, heading: gulf.roles.title.family });
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a kit colour that fails contrast fails the contrast check, and the message names the kit",
    () => {
      // #a8a8a8 on the kit paper #f7f1e6 is about 2.1:1 by the WCAG 2.x formula, under 4.5:1 for small text.
      const kit = kitCopy("contrast", (k) => (k.colours.ink = "#a8a8a8"));
      const run = folio("build", sourceWithKit("plain.md", "contrast", kit));
      expect(run.exitCode).toBe(1);
      expect(run.stderr).toContain('build check "contrast" failed');
      expect(run.stderr).toContain(`text in ink (#a8a8a8) from kit "Larkspur" on paper (${larkspur.colours.paper}) from kit "Larkspur"`);
    },
    BUILD_TIMEOUT_MS,
  );

  // Each fault fails at the kit line of the front matter with its reason; nothing is built.
  const kitFile = (folder: string) => join(workDir, folder, "kit", "kit.json");
  const faults: [string, (folder: string) => string, (folder: string) => string][] = [
    ["missing folder", () => "no-such-kit", (folder) => `kit folder not found: ${join(workDir, folder, "no-such-kit")}`],
    ["unknown key", (folder) => kitCopy(folder, (k) => (k.voice = "voice.md")), (folder) => `kit file ${kitFile(folder)}: unknown key: voice (allowed: name, style, colours, type, fonts, logos)`],
    ["unknown colour role", (folder) => kitCopy(folder, (k) => (k.colours.highlight = "#ffcc00")), (folder) => `kit file ${kitFile(folder)}: colours: unknown role "highlight" (colour roles: `],
    ["unknown type role", (folder) => kitCopy(folder, (k) => (k.type.caption = { family: "Space Mono" })), (folder) => `kit file ${kitFile(folder)}: type: unknown role "caption" (type roles: `],
    ["a size set on a type role", (folder) => kitCopy(folder, (k) => (k.type.heading.size = "2rem")), (folder) => `kit file ${kitFile(folder)}: type.heading.size: a kit sets only the family and the weight of a type role; size, line height and tracking stay with the style (D116)`],
    ["a missing font file", (folder) => kitCopy(folder, (k) => (k.fonts[0].file = "fonts/Missing.ttf")), (folder) => `kit file ${kitFile(folder)}: font file not found: fonts/Missing.ttf`],
    ["a missing logo file", (folder) => kitCopy(folder, (k) => (k.logos.dark = "logo-night.png")), (folder) => `kit file ${kitFile(folder)}: logos.dark: logo file not found: logo-night.png`],
    ["a banned list that is not a list", (folder) => voiceCopy(folder, 'banned: "\u2014"'), (folder) => `voice file ${voiceFile(folder)}: banned must be a list of banned items, one "- item" per line, got "\u2014"`],
    ["an empty banned item", (folder) => voiceCopy(folder, 'banned:\n  - "\u2014"\n  - ""'), (folder) => `voice file ${voiceFile(folder)}: banned item 2 must be a non-empty string, got ""`],
    ["an unknown voice key", (folder) => voiceCopy(folder, 'banned: []\nban: ["\u2014"]'), (folder) => `voice file ${voiceFile(folder)}: unknown key: ban (allowed: banned)`],
    [
      "a font that may not be embedded",
      (folder) => {
        const kit = kitCopy(folder);
        setFsType(join(workDir, folder, "kit", larkspur.fonts[0].file), FS_TYPE_RESTRICTED);
        return kit;
      },
      (folder) => `kit file ${kitFile(folder)}: font file ${join(workDir, folder, "kit", larkspur.fonts[0].file)} may not be embedded: its embedding flag (OS/2 fsType 0x0002) says restricted licence embedding (D31)`,
    ],
  ];
  const voiceFile = (folder: string) => join(workDir, folder, "kit", "voice.md");
  /** A kit copy whose voice.md front matter is yaml; returns the kit path relative to the folder. */
  const voiceCopy = (folder: string, yaml: string) => {
    const kit = kitCopy(folder);
    writeFileSync(voiceFile(folder), `---\n${yaml}\n---\n\nCopy rules.\n`);
    return kit;
  };
  for (const [name, makeKit, reason] of faults) {
    test(`a kit with ${name} fails at the front matter kit line with its reason`, () => {
      const folder = `fault-${name.replaceAll(" ", "-")}`;
      const source = sourceWithKit("plain.md", folder, makeKit(folder));
      const run = folio("build", source);
      expect(run.exitCode).toBe(1);
      expect(run.stderr).toStartWith(`folio: ${source}:${KIT_LINE}: front matter, key "kit": ${reason(folder)}`);
      expect(run.stderr.trimEnd().split("\n")).toHaveLength(1);
      expect(readdirSync(join(workDir, folder))).not.toContain("source");
    }, BUILD_TIMEOUT_MS);
  }
});

// D118: Larkspur's voice.md bans the em dash. Each line of a voice fixture
// that holds one is named by a snippet of it; a data value fails at the line
// of its reference. Lines are counted in the source as the test writes it.
describe("a kit's voice file bans items (D118)", () => {
  const EM_DASH = "\u2014";
  const bannedBy = (folder: string) => `banned by kit "Larkspur" (${join(workDir, folder, "kits", "larkspur", "voice.md")})`;
  /** A copy of a voice fixture and its files in its own folder with the kits, with or without the kit line; returns the source path. */
  const voiceSource = (fixture: string, folder: string, kit: boolean): string => {
    const dir = join(workDir, folder);
    cpSync(join(fixtures, "voice"), dir, { recursive: true });
    cpSync(join(fixtures, "kits"), join(dir, "kits"), { recursive: true });
    const source = join(dir, `${fixture}.md`);
    const text = readFileSync(source, "utf8");
    writeFileSync(source, kit ? text.replace("style: gulf\n", "style: gulf\nkit: kits/larkspur\n") : text);
    return source;
  };
  /** The line of the one source line that holds snippet. */
  const lineOf = (source: string, snippet: string) => {
    const lines = readFileSync(source, "utf8").split("\n");
    const found = lines.flatMap((line, i) => (line.includes(snippet) ? [i + 1] : []));
    expect(found).toHaveLength(1);
    return found[0]!;
  };

  for (const [fixture, places, references] of [
    // A heading, a paragraph, a callout, a chart takeaway, a table cell and a caption; the data value by its reference.
    ["report", ["## The north lantern", "lit the lamp", "south shutter", "takeaway:", "| North Pier", "![The north harbour wall"], [[":data[oil.week]", "oil.week"]]],
    // A speaker note, and a data value in a speaker note.
    ["deck", ["Thank the keepers"], [[":data[season.nights]", "season.nights"]]],
  ] as const) {
    test(
      `a ${fixture} fails at each line that holds the em dash, and builds without the kit`,
      () => {
        const folder = `voice-${fixture}`;
        const source = voiceSource(fixture, folder, true);
        const run = folio("build", source);
        expect(run.exitCode).toBe(1);
        const expected = [
          ...places.map((snippet) => ({ line: lineOf(source, snippet), text: `"${EM_DASH}" is ${bannedBy(folder)}` })),
          ...references.map(([snippet, key]) => ({ line: lineOf(source, snippet), text: `data key "${key}" holds "${EM_DASH}", ${bannedBy(folder)}` })),
        ].sort((a, b) => a.line - b.line);
        expect(run.stderr.trimEnd().split("\n")).toEqual(expected.map((p) => `folio: ${source}:${p.line}: voice: ${p.text}`));
        expect(readdirSync(join(workDir, folder))).not.toContain(fixture);

        buildOk(voiceSource(fixture, `${folder}-no-kit`, false));
      },
      BUILD_TIMEOUT_MS,
    );
  }

  test(
    "a kit with no voice.md has no check",
    () => {
      const source = voiceSource("report", "voice-no-file", true);
      rmSync(join(workDir, "voice-no-file", "kits", "larkspur", "voice.md"));
      buildOk(source);
    },
    BUILD_TIMEOUT_MS,
  );
});

// OpenType OS/2 table: fsType is the uint16 at byte 8; 0x0002 is "restricted licence embedding".
const FS_TYPE_OFFSET = 8;
const FS_TYPE_RESTRICTED = 0x0002;

/** Sets the OS/2 fsType of a TrueType font file in place. */
function setFsType(fontPath: string, fsType: number): void {
  const data = readFileSync(fontPath);
  for (let i = 0; i < data.readUInt16BE(4); i++) {
    const record = 12 + 16 * i;
    if (data.toString("latin1", record, record + 4) !== "OS/2") continue;
    data.writeUInt16BE(fsType, data.readUInt32BE(record + 8) + FS_TYPE_OFFSET);
    writeFileSync(fontPath, data);
    return;
  }
  throw new Error(`no OS/2 table in ${fontPath}`);
}
