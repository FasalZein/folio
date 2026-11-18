// T1: the command is the test seam. These tests run `folio build` on report
// and deck sources whose front matter names a brand kit folder (D28, D115,
// D116) and inspect only the outputs: the page images, the PDF font list, the
// PowerPoint theme, and the exit code and stderr of a failed build. The kit is
// Larkspur, an invented kit in tests/fixtures/kits (D29, D36: no real company's
// brand is committed). The expected values come from its kit.json and from
// styles/gulf/style.json, not from folio.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { getDocumentProxy } from "unpdf";
import { decodePng, encodePng, expectReferenceImages } from "./reference-image";

const repoRoot = join(import.meta.dir, "..");
const cli = join(repoRoot, "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures");
const kitFixture = join(fixtures, "kits", "larkspur");
const gulf = JSON.parse(readFileSync(join(repoRoot, "styles", "gulf", "style.json"), "utf8"));
const larkspur = JSON.parse(readFileSync(join(kitFixture, "kit.json"), "utf8"));
const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load
/** A few folio runs that build nothing; a hang guard, as above. */
const COMMANDS_TIMEOUT_MS = 300_000;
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
  return folioWith(undefined, ...args);
}

/** Runs folio; with home given, as a user whose home folder is home, so the kit register is a test file (never the user's). */
function folioWith(home: string | undefined, ...args: string[]) {
  // AGENTS.md: with a temp HOME, Playwright needs the browser folder of the real home.
  const env = home === undefined ? process.env : { ...process.env, HOME: home, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(homedir(), "Library", "Caches", "ms-playwright") };
  const run = Bun.spawnSync(["bun", cli, ...args], { env, stdout: "pipe", stderr: "pipe" });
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
  // A slash makes it a path; a plain word would be a kit register name (D117).
  return "./kit";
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
    ["missing folder", () => "./no-such-kit", (folder) => `kit folder not found: ${join(workDir, folder, "no-such-kit")}`],
    ["unknown key", (folder) => kitCopy(folder, (k) => (k.voice = "voice.md")), (folder) => `kit file ${kitFile(folder)}: unknown key: voice (allowed: name, style, colours, type, fonts, logos)`],
    ["unknown colour role", (folder) => kitCopy(folder, (k) => (k.colours.highlight = "#ffcc00")), (folder) => `kit file ${kitFile(folder)}: colours: unknown role "highlight" (colour roles: `],
    ["unknown type role", (folder) => kitCopy(folder, (k) => (k.type.caption = { family: "Space Mono" })), (folder) => `kit file ${kitFile(folder)}: type: unknown role "caption" (type roles: `],
    ["a size set on a type role", (folder) => kitCopy(folder, (k) => (k.type.heading.size = "2rem")), (folder) => `kit file ${kitFile(folder)}: type.heading.size: a kit sets only the family and the weight of a type role; size, line height and tracking stay with the style (D116)`],
    ["a missing font file", (folder) => kitCopy(folder, (k) => (k.fonts[0].file = "fonts/Missing.ttf")), (folder) => `kit file ${kitFile(folder)}: font file not found: fonts/Missing.ttf`],
    ["a missing logo file", (folder) => kitCopy(folder, (k) => (k.logos.dark = "logo-night.png")), (folder) => `kit file ${kitFile(folder)}: logos.dark: logo file not found: logo-night.png`],
    ["a banned list that is not a list", (folder) => voiceCopy(folder, 'banned: "\u2014"'), (folder) => `voice file ${voiceFile(folder)}: banned must be a list of banned items, one "- item" per line, got "\u2014"`],
    ["an empty banned item", (folder) => voiceCopy(folder, 'banned:\n  - "\u2014"\n  - ""'), (folder) => `voice file ${voiceFile(folder)}: banned item 2 must be a non-empty string, got ""`],
    ["an unknown voice key", (folder) => voiceCopy(folder, 'banned: []\nban: ["\u2014"]'), (folder) => `voice file ${voiceFile(folder)}: unknown key: ban (allowed: banned)`],
    // #106 review: kit.json paths stay inside the kit folder, so a kit cannot draw a file from elsewhere into an output.
    ...outsideFaults(kitFile),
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

describe("a kit family that the style also ships (#106 review)", () => {
  test(
    "the kit's font file is drawn, not the style's file of the same family",
    () => {
      // The kit names its Space Mono file "Hanken Grotesk", the family of Gulf's own font files.
      const family = gulf.roles.body.family;
      const kit = kitCopy("same-family", (k) => {
        k.fonts[0].family = family;
        for (const role of Object.keys(k.type)) k.type[role].family = family;
      });
      const out = buildOk(sourceWithKit("plain.md", "same-family", kit));
      const fonts = embeddedFontNames(join(out, "source.pdf"));
      expect(fonts.length).toBeGreaterThan(0);
      for (const name of fonts) expect(name.startsWith(KIT_FONT)).toBe(true);
    },
    BUILD_TIMEOUT_MS,
  );
});

describe("the kit register and the kit's default style (D25, D117)", () => {
  /** A temp home folder per test: the register lives in it. */
  function home(folder: string): string {
    const dir = join(workDir, folder, "home");
    mkdirSync(dir, { recursive: true });
    return dir;
  }
  const registerOf = (dir: string) => join(dir, ".config", "folio", "kits.json");

  test("kit add writes the kit with its absolute path, kit list prints it, and a second add leaves one entry", () => {
    const dir = home("register-add");
    for (let i = 0; i < 2; i++) expect(folioWith(dir, "kit", "add", "acme", kitFixture).exitCode).toBe(0);
    const list = folioWith(dir, "kit", "list");
    expect(list.exitCode).toBe(0);
    expect(list.stdout.trimEnd().split("\n")).toEqual([`acme  ${kitFixture}`]);
  }, COMMANDS_TIMEOUT_MS);

  test("kit add with a folder that is not a kit fails and leaves the register as it was", () => {
    const dir = home("register-invalid");
    const notKit = join(workDir, "register-invalid");
    const first = folioWith(dir, "kit", "add", "bad", notKit);
    expect(first.exitCode).toBe(1);
    expect(first.stderr).toContain(`kit folder ${notKit}: no kit.json`);
    expect(existsSync(registerOf(dir))).toBe(false);

    expect(folioWith(dir, "kit", "add", "acme", kitFixture).exitCode).toBe(0);
    const before = readFileSync(registerOf(dir), "utf8");
    // Adding over a registered name with an invalid folder changes nothing too.
    for (const name of ["bad", "acme"]) expect(folioWith(dir, "kit", "add", name, notKit).exitCode).toBe(1);
    expect(readFileSync(registerOf(dir), "utf8")).toBe(before);
    expect(readdirSync(join(dir, ".config", "folio"))).toEqual(["kits.json"]);
  }, COMMANDS_TIMEOUT_MS);

  test("a kit name not in the register fails at the front matter kit line and names folio kit add", () => {
    const dir = home("register-unknown");
    const source = sourceWithKit("plain.md", "register-unknown", "unknown");
    const run = folioWith(dir, "build", source);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toStartWith(`folio: ${source}:${KIT_LINE}: front matter, key "kit": kit "unknown" is not in the kit register; add it with: folio kit add unknown`);
    expect(readdirSync(join(workDir, "register-unknown"))).not.toContain("source");
  }, COMMANDS_TIMEOUT_MS);

  test(
    "a registered kit with no style in the source builds in the kit's default style; the front matter style wins over it, and --style over both",
    () => {
      const folder = "register-style";
      const dir = home(folder);
      // The kit leaves every colour to the style, so the paper shows which style the build used.
      // Its default style is harbour, in a folder inside the kit (#106 review: kit paths stay inside the kit folder); white is harbour on a white paper.
      kitCopy(folder, (k) => {
        delete k.colours;
        k.style = "styles/harbour";
      });
      const harbour = join(workDir, folder, "kit", "styles", "harbour");
      cpSync(join(fixtures, "styles", "harbour"), harbour, { recursive: true });
      const white = join(workDir, folder, "white");
      cpSync(harbour, white, { recursive: true });
      const whiteStyle = JSON.parse(readFileSync(join(white, "style.json"), "utf8"));
      whiteStyle.roles.paper = "#ffffff";
      writeFileSync(join(white, "style.json"), JSON.stringify(whiteStyle));
      const harbourPaper = JSON.parse(readFileSync(join(harbour, "style.json"), "utf8")).roles.paper;
      expect(new Set([harbourPaper, gulf.roles.paper, whiteStyle.roles.paper]).size).toBe(3);
      expect(folioWith(dir, "kit", "add", "acme", join(workDir, folder, "kit")).exitCode).toBe(0);

      const plain = readFileSync(join(fixtures, "plain.md"), "utf8");
      const write = (name: string, styleLine: string) => {
        const source = join(workDir, folder, `${name}.md`);
        writeFileSync(source, plain.replace("style: gulf\n", `${styleLine}kit: acme\n`));
        return source;
      };
      const built = (source: string, ...flags: string[]) => {
        const run = folioWith(dir, "build", source, ...flags);
        expect(run.stderr).toBe("");
        expect(run.exitCode).toBe(0);
        return paperOfPages(source.replace(/\.md$/, ""));
      };
      expect(built(write("kit-style", ""))).toEqual([harbourPaper]);
      expect(built(write("source-style", "style: gulf\n"))).toEqual([gulf.roles.paper]);
      expect(built(write("command-style", "style: gulf\n"), "--style", white)).toEqual([whiteStyle.roles.paper]);
    },
    3 * BUILD_TIMEOUT_MS,
  );

  test("a source with neither a style nor a kit still fails at the front matter for the missing style", () => {
    const source = join(workDir, "no-style.md");
    writeFileSync(source, readFileSync(join(fixtures, "plain.md"), "utf8").replace("style: gulf\n", ""));
    const run = folio("build", source);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toStartWith(`folio: ${source}:1: front matter, key "style": missing`);
  }, COMMANDS_TIMEOUT_MS);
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

/** #106 review: font and logo paths that leave the kit folder, by "..", by an absolute path or through a link; each target file exists. */
function outsideFaults(kitFile: (folder: string) => string): [string, (folder: string) => string, (folder: string) => string][] {
  const kitDir = (folder: string) => join(workDir, folder, "kit");
  const outside = (folder: string, key: string, file: string) => `kit file ${kitFile(folder)}: ${key}: ${file} is outside the kit folder ${kitDir(folder)}; a kit file must be inside its kit folder`;
  const copyOut = (folder: string, from: string, name: string) => cpSync(join(kitFixture, from), join(workDir, folder, name));
  return [
    [
      "a font path outside the kit folder",
      (folder) => {
        const kit = kitCopy(folder, (k) => (k.fonts[0].file = "../SpaceMono.ttf"));
        copyOut(folder, larkspur.fonts[0].file, "SpaceMono.ttf");
        return kit;
      },
      (folder) => outside(folder, "fonts[0].file", "../SpaceMono.ttf"),
    ],
    [
      "a logo path outside the kit folder",
      (folder) => {
        const kit = kitCopy(folder, (k) => (k.logos.light = "../logo.svg"));
        copyOut(folder, "logo-light.svg", "logo.svg");
        return kit;
      },
      (folder) => outside(folder, "logos.light", "../logo.svg"),
    ],
    [
      "a default style path outside the kit folder",
      (folder) => {
        const kit = kitCopy(folder, (k) => (k.style = "../harbour"));
        cpSync(join(fixtures, "styles", "harbour"), join(workDir, folder, "harbour"), { recursive: true });
        return kit;
      },
      (folder) => outside(folder, "style", "../harbour"),
    ],
    [
      "a default style link to a folder outside the kit folder",
      (folder) => {
        const kit = kitCopy(folder, (k) => (k.style = "./linked-style"));
        cpSync(join(fixtures, "styles", "harbour"), join(workDir, folder, "harbour"), { recursive: true });
        symlinkSync(join(workDir, folder, "harbour"), join(kitDir(folder), "linked-style"));
        return kit;
      },
      (folder) => outside(folder, "style", "./linked-style"),
    ],
    [
      "an absolute default style path",
      (folder) => kitCopy(folder, (k) => (k.style = join(fixtures, "styles", "harbour"))),
      (folder) => outside(folder, "style", join(fixtures, "styles", "harbour")),
    ],
    [
      "an absolute logo path",
      (folder) => kitCopy(folder, (k) => (k.logos.dark = join(kitFixture, "logo-dark.png"))),
      (folder) => outside(folder, "logos.dark", join(kitFixture, "logo-dark.png")),
    ],
    [
      "a logo link to a file outside the kit folder",
      (folder) => {
        const kit = kitCopy(folder, (k) => (k.logos.dark = "linked.png"));
        copyOut(folder, "logo-dark.png", "logo.png");
        symlinkSync(join(workDir, folder, "logo.png"), join(kitDir(folder), "linked.png"));
        return kit;
      },
      (folder) => outside(folder, "logos.dark", "linked.png"),
    ],
  ];
}

// #109, D119, styles/gulf/DESIGN.md "Logo places": the expected places come
// from DESIGN.md (heights in CSS px on A4) and styles/gulf/style.json (page
// margins, space-7, body size), at the page image resolution of 150 dpi.
const PX_PER_MM = 96 / 25.4;
const DEVICE_PX_PER_CSS_PX = 150 / 96;
const A4_WIDTH_PX = 210 * PX_PER_MM;
const mmPx = (value: string) => Number(value.replace("mm", "")) * PX_PER_MM;
const remPx = (value: string) => Number(value.replace("rem", "")) * Number(gulf.roles.body.size.replace("pt", "")) * (4 / 3);
const MARGIN_TOP_PX = mmPx(gulf.roles["page-margin-top"]);
const MARGIN_RIGHT_PX = mmPx(gulf.roles["page-margin-right"]);
const SPACE_7_PX = remPx(gulf.roles["space-7"]);
const COVER_LOGO_HEIGHT_PX = 40;
const HEADER_LOGO_HEIGHT_PX = 16;

/** Test logos of one flat colour that fill their whole box, so the drawn box is the coloured pixels. */
const LIGHT_LOGO = { width: 100, height: 40, rgb: [0, 255, 0] };
const DARK_LOGO = { width: 25, height: 10, rgb: [255, 0, 0] };

type Box = { left: number; top: number; right: number; bottom: number };

/** The box (in CSS px) of the pixels near rgb. */
function boxOf(png: string, rgb: number[]): Box | undefined {
  const { width, height, rgba } = decodePng(png);
  let box: Box | undefined;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      if (!rgb.every((c, i) => Math.abs((rgba[at + i] ?? 0) - c) <= NEAR)) continue;
      box = { left: Math.min(box?.left ?? x, x), top: Math.min(box?.top ?? y, y), right: Math.max(box?.right ?? x + 1, x + 1), bottom: Math.max(box?.bottom ?? y + 1, y + 1) };
    }
  }
  if (box === undefined) return undefined;
  const css = (v: number) => v / DEVICE_PX_PER_CSS_PX;
  return { left: css(box.left), top: css(box.top), right: css(box.right), bottom: css(box.bottom) };
}

/** One CSS px: the page image rounds each edge to whole device pixels, and the colour test leaves out the blended edge pixels. */
const EDGE_TOLERANCE_PX = 1;
/** A pixel belongs to a test logo when each channel is this close to the logo colour: the logo's own pixels, not the blended edge or the page's colours. */
const NEAR = 40;

type StructNode = { role?: string; alt?: string; children?: StructNode[] };

/** The alternative text of every Figure in a page's structure tree, in reading order (as tests/pictures.test.ts). */
function figureAlts(node: StructNode): string[] {
  const own = node.role === "Figure" && node.alt !== undefined ? [node.alt] : [];
  return [...own, ...(node.children ?? []).flatMap(figureAlts)];
}

/** The Figure alternative texts of each page of a PDF. */
async function figureAltsByPage(pdfPath: string): Promise<string[][]> {
  const pdf = await getDocumentProxy(new Uint8Array(readFileSync(pdfPath)));
  const pages: string[][] = [];
  for (let n = 1; n <= pdf.numPages; n++) pages.push(figureAlts((await (await pdf.getPage(n)).getStructTree()) as StructNode));
  return pages;
}

/** Each edge within EDGE_TOLERANCE_PX of the expected place. */
function expectBox(actual: Box | undefined, expected: Box): void {
  expect(actual).toBeDefined();
  for (const edge of ["left", "top", "right", "bottom"] as const) expect({ edge, within: Math.abs(actual![edge] - expected[edge]) <= EDGE_TOLERANCE_PX, actual: actual![edge], expected: expected[edge] }).toMatchObject({ edge, within: true });
}

describe("kit logos on pages (#109, D119)", () => {
  /** A Larkspur copy with the two flat test logos: light an SVG, dark a PNG. */
  const logoKit = (folder: string) => {
    const kit = kitCopy(folder, (k) => (k.logos = { light: "flat-light.svg", dark: "flat-dark.png" }));
    const dir = join(workDir, folder, kit);
    const [r, g, b] = LIGHT_LOGO.rgb;
    writeFileSync(join(dir, "flat-light.svg"), `<svg xmlns="http://www.w3.org/2000/svg" width="${LIGHT_LOGO.width}" height="${LIGHT_LOGO.height}"><rect width="100%" height="100%" fill="rgb(${r},${g},${b})"/></svg>`);
    const pixels = Buffer.alloc(DARK_LOGO.width * DARK_LOGO.height * 4);
    for (let at = 0; at < pixels.length; at += 4) pixels.set([...DARK_LOGO.rgb, 255], at);
    writeFileSync(join(dir, "flat-dark.png"), encodePng(DARK_LOGO.width, DARK_LOGO.height, pixels));
    return kit;
  };
  // DESIGN.md: the cover logo's top and right edges at the panel padding (space-7); the panel fills the content area from the page margins.
  const coverWidth = (COVER_LOGO_HEIGHT_PX * LIGHT_LOGO.width) / LIGHT_LOGO.height;
  const coverRight = A4_WIDTH_PX - MARGIN_RIGHT_PX - SPACE_7_PX;
  const coverBox: Box = { left: coverRight - coverWidth, right: coverRight, top: MARGIN_TOP_PX + SPACE_7_PX, bottom: MARGIN_TOP_PX + SPACE_7_PX + COVER_LOGO_HEIGHT_PX };
  // DESIGN.md: the header logo's right edge on the right page margin, centred on the header line (the middle of the top margin).
  const headerWidth = (HEADER_LOGO_HEIGHT_PX * DARK_LOGO.width) / DARK_LOGO.height;
  const headerBox: Box = { left: A4_WIDTH_PX - MARGIN_RIGHT_PX - headerWidth, right: A4_WIDTH_PX - MARGIN_RIGHT_PX, top: (MARGIN_TOP_PX - HEADER_LOGO_HEIGHT_PX) / 2, bottom: (MARGIN_TOP_PX + HEADER_LOGO_HEIGHT_PX) / 2 };
  const pagesOf = (out: string) => readdirSync(out).filter((file) => file.endsWith(".png")).sort().map((file) => join(out, file));

  test(
    "a report: the light logo on the cover panel at the top right, the dark logo at the right of the top margin on the other pages",
    async () => {
      const out = buildOk(sourceWithKit("cover/report.md", "logos-report", logoKit("logos-report")));
      const pages = pagesOf(out);
      // D58: the cover logo carries the kit name as its alternative text in the tagged PDF.
      expect((await figureAltsByPage(join(out, "source.pdf")))[0]).toEqual([larkspur.name]);
      expect(pages.length).toBeGreaterThan(1);
      expectBox(boxOf(pages[0]!, LIGHT_LOGO.rgb), coverBox);
      expect(boxOf(pages[0]!, DARK_LOGO.rgb)).toBeUndefined();
      for (const page of pages.slice(1)) {
        expectBox(boxOf(page, DARK_LOGO.rgb), headerBox);
        expect(boxOf(page, LIGHT_LOGO.rgb)).toBeUndefined();
      }
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a one-pager: the dark logo at the right of the top margin",
    () => {
      const pages = pagesOf(buildOk(sourceWithKit("one-pager/fits.md", "logos-one-pager", logoKit("logos-one-pager"))));
      expect(pages).toHaveLength(1);
      expectBox(boxOf(pages[0]!, DARK_LOGO.rgb), headerBox);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "the Larkspur logos on a report with a cover and on a one-pager match their reference images (T5)",
    () => {
      expectReferenceImages("kit-logos/report", "kit-logos-report-gulf", { beside: ["kits"] });
      expectReferenceImages("kit-logos/one-pager", "kit-logos-one-pager-gulf", { beside: ["kits"] });
    },
    BUILD_TIMEOUT_MS * 2,
  );

  // #110, DESIGN.md "Logo places": the slide cover's dark logo is 96 stage px high, its right
  // edge at x 1760 and its top at y 110 on the 1920 by 1080 stage (D13), 144 stage px per inch.
  const STAGE_WIDTH = 1920;
  const STAGE_PER_INCH = 1920 / (40 / 3);
  const EMU_PER_INCH = 914_400;
  const slideLogo = { width: (96 * DARK_LOGO.width) / DARK_LOGO.height, height: 96, right: 1760, top: 110 };

  test(
    "a deck: the dark logo at the top right of the cover slide only, in the PDF and as a native picture in the PowerPoint file",
    async () => {
      const out = buildOk(sourceWithKit("deck/three-slides.md", "logos-deck", logoKit("logos-deck")));
      const pages = pagesOf(out);
      expect(pages).toHaveLength(3);
      const stagePx = decodePng(pages[0]!).width / DEVICE_PX_PER_CSS_PX / STAGE_WIDTH;
      expectBox(boxOf(pages[0]!, DARK_LOGO.rgb), { left: (slideLogo.right - slideLogo.width) * stagePx, right: slideLogo.right * stagePx, top: slideLogo.top * stagePx, bottom: (slideLogo.top + slideLogo.height) * stagePx });
      for (const page of pages.slice(1)) expect(boxOf(page, DARK_LOGO.rgb)).toBeUndefined();
      // D58: the logo carries the kit name as its alternative text.
      expect(await figureAltsByPage(join(out, "source.pdf"))).toEqual([[larkspur.name], [], []]);
      const parts = unzipSync(new Uint8Array(readFileSync(join(out, "source.pptx"))));
      const pictures = (n: number) => [...strFromU8(parts[`ppt/slides/slide${n}.xml`]!).matchAll(/<p:pic>.*?<\/p:pic>/gs)].map(([xml]) => xml);
      const [picture, ...others] = pictures(1);
      expect(others).toEqual([]);
      expect([pictures(2), pictures(3)]).toEqual([[], []]);
      expect(picture).toMatch(new RegExp(`<p:cNvPr [^>]*descr="${larkspur.name}"`));
      const emu = (stage: number) => Math.round((stage / STAGE_PER_INCH) * EMU_PER_INCH);
      const [, x, y, cx, cy] = picture!.match(/<a:off x="(\d+)" y="(\d+)"\/>\s*<a:ext cx="(\d+)" cy="(\d+)"\/>/)!.map(Number);
      // One EMU of rounding per edge.
      for (const [actual, expected] of [[x, emu(slideLogo.right - slideLogo.width)], [y, emu(slideLogo.top)], [cx, emu(slideLogo.width)], [cy, emu(slideLogo.height)]] as const) expect(Math.abs(actual! - expected)).toBeLessThanOrEqual(1);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "the Larkspur logo on a deck cover matches its reference image (T5)",
    () => expectReferenceImages("kit-logos/deck", "kit-logos-deck-gulf", { beside: ["kits"] }),
    BUILD_TIMEOUT_MS,
  );
});

