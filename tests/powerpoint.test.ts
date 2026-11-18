// T1, T4: the command is the test seam. These tests run `folio build` on deck
// and report sources and read the PowerPoint file as a package (a zip of XML
// parts): the theme, the master, the layouts and the slides (D41). LibreOffice
// (`soffice`) must be installed: one test converts the file to a PDF.
//
// This file imports the text parity check (T4, D127) on purpose: one test
// changes the text of a slide in a built PowerPoint file by hand and proves
// the check names that slide. No source given to `folio build` can make that
// file, so the test calls the check directly on the edited package.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { getDocumentProxy } from "unpdf";
import { checkTextParity } from "../src/build-checks";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures", "deck");
const harbourStyle = join(import.meta.dir, "fixtures", "styles", "harbour");
const gulfStyle = join(import.meta.dir, "..", "styles", "gulf", "style.json");
const reportSource = join(import.meta.dir, "fixtures", "report", "report.md");
const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load
const SOFFICE_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load
const SLIDES = 3;

let workDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-pptx-"));
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

function folio(...args: string[]) {
  const run = Bun.spawnSync(["bun", cli, ...args], { stdout: "pipe", stderr: "pipe" });
  return { exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
}

type Package = Record<string, string>;

// OpenType OS/2 table: fsType is the uint16 at byte 8; 0x0002 is "restricted licence embedding".
const FS_TYPE_OFFSET = 8;
const FS_TYPE_RESTRICTED = 0x0002;

/** Sets the OS/2 fsType of a TrueType font file in place. */
function setFsType(fontPath: string, fsType: number): void {
  const data = readFileSync(fontPath);
  const tableCount = data.readUInt16BE(4);
  for (let i = 0; i < tableCount; i++) {
    const record = 12 + 16 * i;
    if (data.toString("latin1", record, record + 4) === "OS/2") {
      data.writeUInt16BE(fsType, data.readUInt32BE(record + 8) + FS_TYPE_OFFSET);
      writeFileSync(fontPath, data);
      return;
    }
  }
  throw new Error(`no OS/2 table in ${fontPath}`);
}

/** Renames a table of a font file in place, so the font no longer has a table with its tag. */
function renameTable(fontPath: string, tag: string): void {
  const data = readFileSync(fontPath);
  const tableCount = data.readUInt16BE(4);
  for (let i = 0; i < tableCount; i++) {
    const record = 12 + 16 * i;
    if (data.toString("latin1", record, record + 4) === tag) {
      data.write("zzzz", record, "latin1");
      writeFileSync(fontPath, data);
      return;
    }
  }
  throw new Error(`no ${tag} table in ${fontPath}`);
}

/** Builds a copy of a fixture in its own folder and returns the folder of its outputs and the stderr. */
function buildCopy(sourcePath: string, folder: string, ...args: string[]): { out: string; stderr: string } {
  const dir = join(workDir, folder);
  mkdirSync(dir, { recursive: true });
  const source = join(dir, "source.md");
  copyFileSync(sourcePath, source);
  const run = folio("build", source, ...args);
  expect(run.exitCode).toBe(0);
  return { out: join(dir, "source"), stderr: run.stderr };
}

/** The XML parts of a PowerPoint file, by part name. Binary parts are left out. */
function readPackage(path: string): Package {
  const parts = unzipSync(new Uint8Array(readFileSync(path)));
  return Object.fromEntries(Object.entries(parts).filter(([name]) => /\.(xml|rels)$/.test(name)).map(([name, bytes]) => [name, strFromU8(bytes)]));
}

const partsMatching = (pkg: Package, pattern: RegExp) => Object.keys(pkg).filter((name) => pattern.test(name)).sort();
const SLIDE_PART = /^ppt\/slides\/slide\d+\.xml$/;
const LAYOUT_PART = /^ppt\/slideLayouts\/slideLayout\d+\.xml$/;

/** Slide parts in slide order (slide1, slide2, ...). */
function slideParts(pkg: Package): string[] {
  return partsMatching(pkg, SLIDE_PART).sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
}

/** The text of a shape: its paragraphs, each the joined text of its runs. */
function paragraphsOf(shapeXml: string): string[] {
  return [...shapeXml.matchAll(/<a:p>([\s\S]*?)<\/a:p>/g)].map(([, p]) => [...p!.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(([, t]) => t).join("")).filter((p) => p !== "");
}

/** The placeholder shapes of a slide or layout part: type, idx and paragraphs. */
function placeholders(xml: string): { type: string; idx: string; text: string[] }[] {
  return [...xml.matchAll(/<p:sp>([\s\S]*?)<\/p:sp>/g)].flatMap(([, sp]) => {
    const ph = sp!.match(/<p:ph\b([^>]*)\/>/);
    if (ph === null) return [];
    const attr = (name: string) => ph[1]!.match(new RegExp(`${name}="([^"]*)"`))?.[1] ?? "";
    return [{ type: attr("type"), idx: attr("idx"), text: paragraphsOf(sp!) }];
  });
}

/** The layout part each slide uses, by its relationship. */
function layoutOfSlide(pkg: Package, slidePart: string): string {
  const rels = pkg[slidePart.replace("slides/", "slides/_rels/") + ".rels"]!;
  const target = rels.match(/Target="\.\.\/slideLayouts\/(slideLayout\d+\.xml)"/)![1]!;
  return `ppt/slideLayouts/${target}`;
}

const layoutName = (xml: string) => xml.match(/<p:cSld name="([^"]*)"/)![1]!;

/** The colour slots and the heading and body fonts of a theme part. */
function themeValues(themeXml: string) {
  const scheme = themeXml.match(/<a:clrScheme\b[\s\S]*?<\/a:clrScheme>/)![0];
  const slots = Object.fromEntries([...scheme.matchAll(/<a:(\w+)><a:(?:srgbClr|sysClr)\b[^>]*?(?:lastClr|val)="([0-9A-Fa-f]{6})"/g)].map(([, slot, hex]) => [slot!, `#${hex!.toLowerCase()}`]));
  const font = (kind: string) => themeXml.match(new RegExp(`<a:${kind}><a:latin typeface="([^"]*)"`))![1]!;
  return { slots, heading: font("majorFont"), body: font("minorFont") };
}

/** The type role of each region of the cover and statement layouts (the slide grid in the specification). */
const REGION_ROLES: Record<string, string> = { title: "display", subtitle: "body", statement: "title", body: "body" };

type StyleFile = { roles: Record<string, string | { family: string }> };
const readStyle = (path: string) => JSON.parse(readFileSync(path, "utf8")) as StyleFile;

/** D76: the theme a style must give: the role behind each of the twelve colour slots, and the heading and body fonts. */
function expectedTheme(style: StyleFile) {
  const role = (name: string) => style.roles[name] as string;
  const family = (name: string) => (style.roles[name] as { family: string }).family;
  return {
    slots: {
      dk1: role("ink"),
      lt1: role("paper"),
      dk2: role("panel"),
      lt2: role("card"),
      accent1: role("accent"),
      accent2: role("tile"),
      accent3: role("muted"),
      accent4: role("line"),
      accent5: role("panel-muted"),
      accent6: role("panel-ink"),
      hlink: role("accent"),
      folHlink: role("muted"),
    },
    heading: family("title"),
    body: family("body"),
  };
}

/** Every literal colour element of an XML part, as written. */
const literalColours = (xml: string) => xml.match(/<a:(srgbClr|sysClr|scrgbClr|hslClr|prstClr)\b[^>]*>/g) ?? [];

/** Per slide: its layout name and its placeholders with their text. The same for any style. */
function structure(pkg: Package) {
  return slideParts(pkg).map((slide) => ({ layout: layoutName(pkg[layoutOfSlide(pkg, slide)]!), placeholders: placeholders(pkg[slide]!) }));
}

describe("PowerPoint output", () => {
  let gulfPkg: Package;
  let gulfOut: string;
  let harbourPkg: Package;
  let gulfStderr: string;

  beforeAll(() => {
    const gulf = buildCopy(join(fixtures, "three-slides.md"), "gulf", "--style", gulfStyle);
    gulfOut = gulf.out;
    gulfStderr = gulf.stderr;
    gulfPkg = readPackage(join(gulf.out, "source.pptx"));
    harbourPkg = readPackage(join(buildCopy(join(fixtures, "three-slides.md"), "harbour", "--style", harbourStyle).out, "source.pptx"));
  }, BUILD_TIMEOUT_MS * 2);

  test("a three-slide deck writes a PowerPoint file beside the PDF: one theme, one master, one layout per layout in use, each slide title a placeholder", () => {
    expect(existsSync(join(gulfOut, "source.pdf"))).toBe(true);
    expect(partsMatching(gulfPkg, /^ppt\/slideMasters\/slideMaster\d+\.xml$/)).toHaveLength(1);
    // One theme for the slides: the one the slide master names. pptx-ts always
    // writes a notes master too, which takes a theme part of its own.
    const themeOf = (relsPart: string) => [...gulfPkg[relsPart]!.matchAll(/Target="\.\.\/theme\/(theme\d+\.xml)"/g)].map(([, t]) => t);
    expect(themeOf("ppt/slideMasters/_rels/slideMaster1.xml.rels")).toEqual(["theme1.xml"]);
    expect(partsMatching(gulfPkg, /^ppt\/theme\/theme\d+\.xml$/)).toEqual(["ppt/theme/theme1.xml", "ppt/theme/theme2.xml"]);
    expect(themeOf("ppt/notesMasters/_rels/notesMaster1.xml.rels")).toEqual(["theme2.xml"]);

    const slides = slideParts(gulfPkg);
    expect(slides).toHaveLength(SLIDES);
    const layouts = partsMatching(gulfPkg, LAYOUT_PART);
    // three-slides.md uses the cover layout once and the statement layout twice.
    expect(layouts.map((part) => layoutName(gulfPkg[part]!)).sort()).toEqual(["cover", "statement"]);
    expect(new Set(slides.map((slide) => layoutOfSlide(gulfPkg, slide)))).toEqual(new Set(layouts));

    // Every slide placeholder binds to a placeholder of its layout with the same type and idx.
    for (const slide of slides) {
      const layoutPlaceholders = placeholders(gulfPkg[layoutOfSlide(gulfPkg, slide)]!).map(({ type, idx }) => `${type}/${idx}`);
      for (const { type, idx } of placeholders(gulfPkg[slide]!)) expect(layoutPlaceholders).toContain(`${type}/${idx}`);
    }

    const titles = slides.map((slide) => placeholders(gulfPkg[slide]!).find((p) => p.type === "title")?.text);
    expect(titles).toEqual([
      ["Harbour Lantern Review"],
      ["The north lantern burned every night of the quarter."],
      // The callout is not native yet: its text follows the statement as plain text.
      ["The south shutter needs new hinges before the first storm.", "Close the south shutter by hand until the hinges arrive."],
    ]);
    const bodies = slides.map((slide) => placeholders(gulfPkg[slide]!).filter((p) => p.type === "body").map((p) => p.text));
    // Slide 3 leaves its body region empty: the slide keeps the layout's body placeholder, with no text.
    expect(bodies).toEqual([[["Second quarter report to the harbour board"]], [["Nine hours on each full fill of oil, with the wick trimmed twice a night."]], [[]]]);
  });

  test("the build says on stderr which region content the PowerPoint file holds only as plain text", () => {
    const line = readFileSync(join(fixtures, "three-slides.md"), "utf8").split("\n").indexOf(':::callout{type="warning"}') + 1;
    expect(gulfStderr).toBe(`folio: ${join(workDir, "gulf", "source.md")}:${line}: slide 3: region "statement": the PowerPoint file holds this callout as plain text\n`);
  });

  test("the theme colours and fonts equal the role values of the style", () => {
    for (const [pkg, style] of [[gulfPkg, gulfStyle], [harbourPkg, join(harbourStyle, "style.json")]] as const) {
      // The slide theme, and the notes master's theme with it.
      for (const part of ["ppt/theme/theme1.xml", "ppt/theme/theme2.xml"]) expect(themeValues(pkg[part]!)).toEqual(expectedTheme(readStyle(style)));
    }
  });

  // #43 (from the slice review of #59): a layout part holds no literal colour;
  // a slide part holds a status or evidence value only where a block asks for
  // that colour by role, and no block of three-slides.md does. The writer
  // test (tests/deck-writer.test.ts) covers a colour asked for by role.
  test("the layout and slide parts hold no literal colour (no block asks for a status or evidence colour), and no literal font name", () => {
    for (const pkg of [gulfPkg, harbourPkg]) {
      const parts = [...partsMatching(pkg, LAYOUT_PART), ...partsMatching(pkg, SLIDE_PART)];
      expect(parts.length).toBe(2 + SLIDES);
      for (const part of parts) {
        const xml = pkg[part]!;
        expect({ part, colours: literalColours(xml) }).toEqual({ part, colours: [] });
        const faces = [...xml.matchAll(/<a:(?:latin|ea|cs|sym)\b[^>]*typeface="([^"]*)"/g)].map(([, face]) => face!);
        expect({ part, faces: faces.filter((face) => !face.startsWith("+")) }).toEqual({ part, faces: [] });
        // Text uses the theme fonts by reference.
        expect(faces.length).toBeGreaterThan(0);
      }
    }
  });

  test("D42, D73: every text body has autofit off and zero insets; each run has its role size times the slide type scale, its tracking as letter spacing, and line spacing in points", () => {
    const tracked: number[] = [];
    for (const [pkg, stylePath] of [[gulfPkg, gulfStyle], [harbourPkg, join(harbourStyle, "style.json")]] as const) {
      const style = readStyle(stylePath);
      const typeRole = (name: string) => style.roles[name] as unknown as { size: string; "line-height": number; tracking: string };
      const bodyPt = Number(typeRole("body").size.replace(/pt$/, ""));
      const scale = style.roles["slide-type-scale"] as unknown as number;
      // A role size is in pt or in rem; rem is the print body size.
      const sizePt = (role: string) => {
        const size = typeRole(role).size;
        return (size.endsWith("rem") ? Number(size.slice(0, -3)) * bodyPt : Number(size.replace(/pt$/, ""))) * scale;
      };
      // The test styles give tracking as 0 or in em; em is the slide font size, as in CSS.
      const trackingPt = (role: string) => {
        const tracking = typeRole(role).tracking;
        if (tracking === "0") return 0;
        expect(tracking).toMatch(/^-?[\d.]+em$/);
        return Number(tracking.slice(0, -2)) * sizePt(role);
      };
      for (const part of [...partsMatching(pkg, LAYOUT_PART), ...partsMatching(pkg, SLIDE_PART)]) {
        const bodies = [...pkg[part]!.matchAll(/<p:txBody>([\s\S]*?)<\/p:txBody>/g)].map(([, body]) => body!);
        expect(bodies.length).toBeGreaterThan(0);
        for (const body of bodies) {
          const bodyPr = body.match(/<a:bodyPr\b([^>]*)>([\s\S]*?)<\/a:bodyPr>/);
          expect({ part, bodyPr: bodyPr?.[2] }).toEqual({ part, bodyPr: "<a:noAutofit/>" });
          for (const inset of ["lIns", "tIns", "rIns", "bIns"]) expect({ part, inset, value: bodyPr![1]!.match(new RegExp(`${inset}="(\\d+)"`))?.[1] }).toEqual({ part, inset, value: "0" });
        }
      }
      for (const slide of slideParts(pkg)) {
        for (const [, sp] of pkg[slide]!.matchAll(/<p:sp>([\s\S]*?)<\/p:sp>/g)) {
          const region = sp!.match(/<p:cNvPr id="\d+" name="([^"]*)"/)![1]!;
          const role = REGION_ROLES[region]!;
          for (const [, p] of sp!.matchAll(/<a:p>([\s\S]*?)<\/a:p>/g)) {
            if (!p!.includes("<a:t>")) continue;
            // sz and spcPts are hundredths of a point.
            const spacing = Number(p!.match(/<a:lnSpc><a:spcPts val="(\d+)"\/><\/a:lnSpc>/)?.[1]) / 100;
            const sizes = [...p!.matchAll(/<a:rPr\b[^>]*\bsz="(\d+)"/g)].map(([, sz]) => Number(sz) / 100);
            expect(sizes.length).toBeGreaterThan(0);
            for (const size of sizes) expect(size).toBeCloseTo(sizePt(role), 1);
            // spc is hundredths of a point; no spc is no letter spacing.
            const letterSpacing = [...p!.matchAll(/<a:rPr\b([^>]*)>/g)].map(([, attrs]) => Number(attrs!.match(/\bspc="(-?\d+)"/)?.[1] ?? 0) / 100);
            for (const spc of letterSpacing) expect(spc).toBeCloseTo(trackingPt(role), 1);
            tracked.push(...letterSpacing.filter((spc) => spc !== 0));
            expect(spacing).toBeCloseTo(sizePt(role) * typeRole(role)["line-height"], 1);
          }
        }
      }
    }
    // Gulf's display and title roles are tracked (-0.03em).
    expect(tracked.length).toBeGreaterThan(0);
  });

  test("D42: the Gulf font files are embedded in the package as EOT data that holds the whole font file", () => {
    const bytes = unzipSync(new Uint8Array(readFileSync(join(gulfOut, "source.pptx"))));
    const presentation = strFromU8(bytes["ppt/presentation.xml"]!);
    expect(presentation).toContain('embedTrueTypeFonts="1"');
    const list = presentation.match(/<p:embeddedFontLst>([\s\S]*?)<\/p:embeddedFontLst>/)?.[1] ?? "";
    expect([...list.matchAll(/<p:font typeface="([^"]*)"/g)].map(([, face]) => face)).toEqual(["Hanken Grotesk"]);
    // Gulf has an upright and an italic file: the regular and italic slots.
    const slots = [...list.matchAll(/<p:(regular|bold|italic|boldItalic) r:id="([^"]*)"\/>/g)].map(([, slot, id]) => [slot!, id!] as const);
    expect(slots.map(([slot]) => slot).sort()).toEqual(["italic", "regular"]);
    const rels = strFromU8(bytes["ppt/_rels/presentation.xml.rels"]!);
    const fontsDir = join(import.meta.dir, "..", "styles", "gulf", "fonts");
    const files = { regular: "HankenGrotesk[wght].ttf", italic: "HankenGrotesk-Italic[wght].ttf" } as Record<string, string>;
    for (const [slot, id] of slots) {
      const target = rels.match(new RegExp(`<Relationship Id="${id}"[^>]*Target="([^"]*)"`))![1]!;
      const data = bytes[`ppt/${target}`]!;
      const font = new Uint8Array(readFileSync(join(fontsDir, files[slot]!)));
      // EOT (W3C submission, 2008): EOTSize, FontDataSize, Version 0x00020001, Flags 0 (no compression), then MagicNumber 0x504C at byte 34; the font data ends the record.
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
      expect(view.getUint32(0, true)).toBe(data.length);
      expect(view.getUint32(4, true)).toBe(font.length);
      expect(view.getUint32(8, true)).toBe(0x00020001);
      expect(view.getUint32(12, true)).toBe(0);
      expect(view.getUint16(34, true)).toBe(0x504c);
      expect(Buffer.from(data.subarray(data.length - font.length)).equals(Buffer.from(font))).toBe(true);
    }
  });

  test("D31: a style font whose embedding flag forbids embedding fails the deck build, naming the font file; nothing is written", () => {
    const style = join(workDir, "styles", "restricted");
    cpSync(harbourStyle, style, { recursive: true });
    const fontPath = join(style, "fonts", "SpaceMono-Regular.ttf");
    setFsType(fontPath, FS_TYPE_RESTRICTED);
    const dir = join(workDir, "restricted");
    mkdirSync(dir, { recursive: true });
    const source = join(dir, "source.md");
    copyFileSync(join(fixtures, "three-slides.md"), source);
    const run = folio("build", source, "--style", style);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toBe(`folio: font file ${fontPath} may not be embedded in the PowerPoint file: its embedding flag (OS/2 fsType 0x0002) says restricted licence embedding (D31)\n`);
    expect(existsSync(join(dir, "source"))).toBe(false);
  });

  // #80: the style check reads only the tables it needs. The EOT wrap reads
  // OS/2, head and name; the line count prediction reads the font through
  // opentype.js, which needs cmap. D127: the whole message is folio's, with no
  // text from the library.
  const damagedReasons = {
    "OS/2": (path: string) => `folio: font file ${path} cannot be embedded in the PowerPoint file: the EOT wrap cannot read it: it has no OS/2, head or name table\n`,
    cmap: (path: string) => `folio: font file ${path} cannot be read to measure text: it has no "cmap" table (D31)\n`,
  };
  for (const [tag, reader] of [["OS/2", "the EOT wrap"], ["cmap", "the text measure"]] as const) {
    test(`#80, D127: a style font file with no ${tag} table, which ${reader} cannot read, fails the deck build with folio's reason naming the font file; nothing is written`, () => {
      const style = join(workDir, "styles", `no-${tag.replace("/", "")}`);
      cpSync(harbourStyle, style, { recursive: true });
      const fontPath = join(style, "fonts", "SpaceMono-Regular.ttf");
      renameTable(fontPath, tag);
      const dir = join(workDir, `no-${tag.replace("/", "")}`);
      mkdirSync(dir, { recursive: true });
      const source = join(dir, "source.md");
      copyFileSync(join(fixtures, "three-slides.md"), source);
      const run = folio("build", source, "--style", style);
      expect(run.exitCode).toBe(1);
      expect(run.stderr).toBe(damagedReasons[tag](fontPath));
      expect(existsSync(join(dir, "source"))).toBe(false);
    });
  }

  // T4: every deck build runs the text parity check. The sources that once
  // made it fail (a mark, an ordered list, a soft hyphen or a zero-width space)
  // build now and are tested through the command below; no known source makes
  // the writer's text differ from the PDF any more. So this test calls the
  // check directly on a changed copy of a built package to prove it finds a
  // difference and names the slide.
  test("T4: the text parity check passes on a built deck and names the one slide whose PowerPoint text was changed", async () => {
    // pdf.js takes over the bytes it reads, so each check reads the file again.
    const pdf = () => new Uint8Array(readFileSync(join(gulfOut, "source.pdf")));
    const pptx = new Uint8Array(readFileSync(join(gulfOut, "source.pptx")));
    expect(await checkTextParity(pdf(), pptx)).toEqual([]);
    const parts = unzipSync(pptx);
    parts["ppt/slides/slide2.xml"] = strToU8(strFromU8(parts["ppt/slides/slide2.xml"]!).replace("every night", "most nights"));
    const problems = await checkTextParity(pdf(), zipSync(parts));
    expect(problems).toEqual(['slide 2: the PowerPoint text differs from the PDF text (whitespace left out): the PDF has "everynight" where the PowerPoint file has "mostnights"']);
  });

  test(
    "D42, T4: a text box that wraps to fewer lines in Chrome than its font file predicts for PowerPoint fails the text fit check; nothing is written",
    () => {
      // A Gulf copy whose body weight is 100: Chrome draws the variable font
      // at that weight, with narrower letters. The PowerPoint file and the
      // prediction use the font's default weight (400), so the body wraps to
      // more lines there: a real difference between the two renders.
      const style = join(workDir, "styles", "thin-body");
      cpSync(join(gulfStyle, ".."), style, { recursive: true });
      const data = JSON.parse(readFileSync(join(style, "style.json"), "utf8")) as { roles: Record<string, { weight: number }> };
      data.roles.body!.weight = 100;
      writeFileSync(join(style, "style.json"), JSON.stringify(data, null, 2));
      const words = "Nine hours on each full fill of oil with the wick trimmed twice a night and the glass cleaned of soot each morning by the keeper on watch while the south shutter was closed by hand".split(" ");
      // One body per length: each line break is passed one word at a time.
      const slides = words.slice(9).map((_, i) => statementSlide("The north lantern.", words.slice(0, i + 10).join(" ") + "."));
      const run = buildDeck("thin-body", slides.join(""), "--style", style);
      expect(run.exitCode).toBe(1);
      const failures = run.stderr.trimEnd().split("\n");
      expect(failures.length).toBeGreaterThan(0);
      for (const failure of failures) {
        const [, chrome, predicted] = failure.match(/^folio: build check "text fit" failed: slide \d+: region "body" has (\d+) lines? in the Chrome render, but the font file predicts (\d+) lines? in PowerPoint$/)!;
        expect(Number(chrome)).toBeLessThan(Number(predicted));
      }
      const dir = join(workDir, "thin-body");
      expect(existsSync(join(dir, "source"))).toBe(false);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "bold, italic and a link in a region are written as runs with their formatting and the link target",
    () => {
      const dir = join(workDir, "inline");
      mkdirSync(dir, { recursive: true });
      const source = join(dir, "source.md");
      writeFileSync(source, readFileSync(join(fixtures, "three-slides.md"), "utf8").replace("Nine hours on each full fill of oil", "Nine **hours** on each *full* fill of [oil](https://example.com/oil)"));
      const run = folio("build", source, "--style", gulfStyle);
      expect(run.exitCode).toBe(0);
      const pkg = readPackage(join(dir, "source", "source.pptx"));
      const body = [...pkg["ppt/slides/slide2.xml"]!.matchAll(/<p:sp>([\s\S]*?)<\/p:sp>/g)].map(([, sp]) => sp!).find((sp) => sp.includes('name="body"'))!;
      const runs = [...body.matchAll(/<a:r>([\s\S]*?)<\/a:r>/g)].map(([, r]) => ({
        text: r!.match(/<a:t>([^<]*)<\/a:t>/)![1],
        bold: /<a:rPr\b[^>]*\bb="1"/.test(r!),
        italic: /<a:rPr\b[^>]*\bi="1"/.test(r!),
        link: r!.match(/<a:hlinkClick r:id="([^"]*)"/)?.[1],
      }));
      const rels = pkg["ppt/slides/_rels/slide2.xml.rels"]!;
      const target = (id: string | undefined) => (id === undefined ? undefined : rels.match(new RegExp(`<Relationship Id="${id}"[^>]*Target="([^"]*)"`))?.[1]);
      expect(runs.map((r) => ({ ...r, link: target(r.link) }))).toEqual([
        { text: "Nine ", bold: false, italic: false, link: undefined },
        { text: "hours", bold: true, italic: false, link: undefined },
        { text: " on each ", bold: false, italic: false, link: undefined },
        { text: "full", bold: false, italic: true, link: undefined },
        { text: " fill of ", bold: false, italic: false, link: undefined },
        { text: "oil", bold: false, italic: false, link: "https://example.com/oil" },
        { text: ", with the wick trimmed twice a night.", bold: false, italic: false, link: undefined },
      ]);
    },
    BUILD_TIMEOUT_MS,
  );

  test("two styles give two different themes and the same slide structure", () => {
    expect(themeValues(gulfPkg["ppt/theme/theme1.xml"]!)).not.toEqual(themeValues(harbourPkg["ppt/theme/theme1.xml"]!));
    expect(structure(harbourPkg)).toEqual(structure(gulfPkg));
  });

  test(
    "LibreOffice converts the PowerPoint file to a PDF of three pages with no error",
    async () => {
      const dir = mkdtempSync(join(workDir, "soffice-"));
      copyFileSync(join(gulfOut, "source.pptx"), join(dir, "deck.pptx"));
      const run = Bun.spawnSync(
        ["soffice", `-env:UserInstallation=file://${join(dir, "profile")}`, "--headless", "--convert-to", "pdf", "--outdir", dir, join(dir, "deck.pptx")],
        { stdout: "pipe", stderr: "pipe", timeout: SOFFICE_TIMEOUT_MS },
      );
      expect(run.exitCode).toBe(0);
      expect(run.stderr.toString()).not.toMatch(/error/i);
      const pdf = await getDocumentProxy(new Uint8Array(readFileSync(join(dir, "deck.pdf"))));
      expect(pdf.numPages).toBe(SLIDES);
    },
    SOFFICE_TIMEOUT_MS,
  );

  // D122: a type role uses the theme heading font when its family is the title
  // family and the body font when it is the body family. two-families.md draws
  // every type role: display (tile-grid title), title (statement), heading
  // (decision tree node names), body, label and number (stat row).
  const twoFamilies = join(fixtures, "two-families.md");

  test(
    "a style with title in one family and heading, body, label and number in another builds; the heading runs use the theme body font, the title runs the theme heading font",
    () => {
      const { out } = buildCopy(twoFamilies, "two-families", "--style", join(import.meta.dir, "fixtures", "styles", "gulf-two-families"));
      const pkg = readPackage(join(out, "source.pptx"));
      expect(themeValues(pkg["ppt/theme/theme1.xml"]!)).toMatchObject({ heading: "Space Mono", body: "Hanken Grotesk" });
      // Each run names a theme font, not a family, so a theme font change restyles it.
      const runs = slideParts(pkg).map((part) => [...pkg[part]!.matchAll(/<a:r>([\s\S]*?)<\/a:r>/g)].map(([, run]) => [run!.match(/<a:t>([^<]*)<\/a:t>/)?.[1], run!.match(/<a:latin\b[^>]*typeface="([^"]*)"/)?.[1]]));
      expect(runs).toEqual([
        [["Pilots in 2026", "+mj-lt"], ["Pilots run", "+mn-lt"], ["12", "+mn-lt"], ["Pilots kept", "+mn-lt"], ["7", "+mn-lt"]],
        [["Pilots start only with a budget.", "+mj-lt"], ["Pilot request", "+mn-lt"], ["Fits the roadmap?", "+mn-lt"], ["yes", "+mn-lt"], ["Run a pilot", "+mn-lt"]],
      ]);
    },
    BUILD_TIMEOUT_MS,
  );

  // Title and body give the two theme fonts, so a third family sits on one of the other four type roles.
  test.each(["display", "heading", "label", "number"])(
    "a style whose %s role uses a third family fails, naming the role, its family and the two allowed families; nothing is written",
    (role) => {
      const style = join(workDir, "styles", `third-font-${role}`);
      mkdirSync(style, { recursive: true });
      const data = JSON.parse(readFileSync(gulfStyle, "utf8")) as { name: string; fonts: { family: string; file: string }[]; roles: Record<string, { family: string }> };
      for (const font of data.fonts) font.file = join(gulfStyle, "..", font.file);
      // A second family name for the same font file, on one role only: the slides draw the same in Chrome.
      data.fonts.push({ ...data.fonts[0]!, family: "Gulf Display" });
      data.roles[role]!.family = "Gulf Display";
      writeFileSync(join(style, "style.json"), JSON.stringify(data, null, 2));
      const dir = join(workDir, `third-font-${role}`);
      mkdirSync(dir, { recursive: true });
      const source = join(dir, "source.md");
      copyFileSync(twoFamilies, source);
      const run = folio("build", source, "--style", style);
      expect(run.exitCode).toBe(1);
      expect(run.stderr).toBe(`folio: style ${data.name}: role ${role} uses the font "Gulf Display", but a slide can use only the title family "Hanken Grotesk" (the PowerPoint heading font) or the body family "Hanken Grotesk" (the PowerPoint body font)\n`);
      expect(existsSync(join(dir, "source"))).toBe(false);
    },
    BUILD_TIMEOUT_MS,
  );

  // Ticket #29: the label and the mark are written as plain words until #43
  // styles them. A marked title stays whole; a label is kept, with a notice.
  test(
    "a slide title with a mark holds the whole title once, and a label is kept as plain text with a notice",
    () => {
      const labelsDeck = join(import.meta.dir, "fixtures", "labels", "deck.md");
      const { out, stderr } = buildCopy(labelsDeck, "labels");
      const pkg = readPackage(join(out, "source.pptx"));
      const titles = slideParts(pkg).map((part) => placeholders(pkg[part]!).find((p) => p.type === "title")?.text ?? []);
      expect(titles).toEqual([
        ["Annual review 2026", "Shorter waits at every clinic, with more visits seen"],
        ["Visits", "Where the 48,200 visits came from"],
      ]);
      const lines = readFileSync(labelsDeck, "utf8").split("\n");
      for (const label of [":label[Annual review 2026]", ":label[Visits]"]) {
        const line = lines.findIndex((l) => l.includes(label)) + 1;
        expect(stderr).toMatch(new RegExp(`source\\.md:${line}: slide \\d: region "[a-z]+": the PowerPoint file holds this label as plain text`));
      }
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a report source writes no PowerPoint file",
    () => {
      const { out, stderr } = buildCopy(reportSource, "report");
      expect(stderr).toBe("");
      expect(readdirSync(out).some((file) => file.endsWith(".pdf"))).toBe(true);
      expect(readdirSync(out).filter((file) => file.endsWith(".pptx"))).toEqual([]);
    },
    BUILD_TIMEOUT_MS,
  );

  // Ticket #50 (from the slice review of #40): the output folder holds only
  // what the last build wrote.
  test(
    "a deck source rebuilt as a report leaves no PowerPoint file of the deck build",
    () => {
      const deck = buildDeck("deck-then-report", statementSlide("The north lantern.", "It burned every night."));
      expect(deck.exitCode).toBe(0);
      expect(existsSync(join(deck.out, "source.pptx"))).toBe(true);

      copyFileSync(reportSource, join(workDir, "deck-then-report", "source.md"));
      const report = folio("build", join(workDir, "deck-then-report", "source.md"));
      expect(report.stderr).toBe("");
      expect(report.exitCode).toBe(0);
      expect(readdirSync(deck.out).filter((file) => file.endsWith(".pptx"))).toEqual([]);
    },
    BUILD_TIMEOUT_MS,
  );
});

/** Writes a deck source in Gulf with the given slides and builds it. */
function buildDeck(folder: string, slides: string, ...args: string[]) {
  const dir = join(workDir, folder);
  mkdirSync(dir, { recursive: true });
  const source = join(dir, "source.md");
  writeFileSync(source, `---\ntype: deck\nstyle: gulf\ntitle: Harbour\ndate: 2026-11-13\nstatus: draft\nconfidentiality: Internal\n---\n\n${slides}`);
  return { ...folio("build", source, ...args), out: join(dir, "source") };
}

const statementSlide = (statement: string, body: string) => `::slide{layout="statement"}\n\n:::statement\n${statement}\n:::\n\n:::body\n${body}\n:::\n\n`;

/** The paragraphs of the placeholder named by region on a slide part. */
function regionText(pkg: Package, slide: number, region: string): string[] {
  const sp = [...pkg[`ppt/slides/slide${slide}.xml`]!.matchAll(/<p:sp>([\s\S]*?)<\/p:sp>/g)].map(([, s]) => s!).find((s) => s.includes(`name="${region}"`))!;
  return paragraphsOf(sp);
}

describe("deck inputs the PowerPoint checks must pass", () => {
  test(
    "a paragraph written over two source lines is one paragraph in the PowerPoint file, and the build passes the text fit check",
    () => {
      const run = buildDeck("soft-break", statementSlide("The north lantern burned every night.", "The north lantern burned every night\nof the quarter."));
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      expect(regionText(readPackage(join(run.out, "source.pptx")), 1, "body")).toEqual(["The north lantern burned every night of the quarter."]);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a hard line break in a paragraph is a line break inside one PowerPoint paragraph, and the build passes the text fit check",
    () => {
      // A backslash and two trailing spaces both end a source line with a hard break.
      const run = buildDeck("hard-break", statementSlide("The north lantern burned every night.", "The north lantern burned\\\nevery night of the quarter.  \nThe keepers trimmed the wick."));
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const pkg = readPackage(join(run.out, "source.pptx"));
      const sp = [...pkg["ppt/slides/slide1.xml"]!.matchAll(/<p:sp>([\s\S]*?)<\/p:sp>/g)].map(([, s]) => s!).find((s) => s.includes('name="body"'))!;
      const paragraphs = [...sp.matchAll(/<a:p>([\s\S]*?)<\/a:p>/g)].map(([, p]) => p!);
      expect(paragraphs).toHaveLength(1);
      // The text of the paragraph, with each line break as "|".
      const text = [...paragraphs[0]!.matchAll(/<a:t>([^<]*)<\/a:t>|<a:br\b[^>]*\/?>/g)].map(([tag, t]) => (tag.startsWith("<a:br") ? "|" : t)).join("");
      expect(text).toBe("The north lantern burned|every night of the quarter.|The keepers trimmed the wick.");
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "D42: Gulf statement titles of every length from one to five lines build: the tracked titles wrap alike in Chrome and in the prediction",
    () => {
      const words = "The north lantern burned every night of the quarter while the keepers trimmed each wick and cleaned the glass of soot before the storms came in from the west across the harbour".split(" ");
      // One title per length, from 4 words to the whole sentence: each line break is passed one word at a time.
      const slides = words.slice(3).map((_, i) => statementSlide(words.slice(0, i + 4).join(" ") + ".", "Body."));
      const run = buildDeck("titles", slides.join(""));
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
    },
    BUILD_TIMEOUT_MS * 2,
  );

  test(
    "an ordered list in a region keeps its item numbers in the PowerPoint text, and the build passes the text parity check",
    () => {
      const run = buildDeck("ordered-list", statementSlide("Two steps before the storm.", "1. Close the shutter\n2. Trim the wick"));
      expect(run.stderr).toMatch(/the PowerPoint file holds this list as plain text\n$/);
      expect(run.exitCode).toBe(0);
      expect(regionText(readPackage(join(run.out, "source.pptx")), 1, "body")).toEqual(["1. Close the shutter", "2. Trim the wick"]);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a soft hyphen and a zero-width space in a source pass the text parity check",
    () => {
      const run = buildDeck("invisible", statementSlide("The light\u00adhouse burned every night.", "The wick\u200btrimmer came twice a night."));
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "D42, #61: text boxes near a line break with kerning pairs, ligature pairs, soft hyphens and a tracked Gulf title build; each run is kerned; Chrome has PowerPoint's line counts",
    async () => {
      // The line count of each box in Microsoft PowerPoint 16.115, measured for #61
      // (report: the PowerPoint PDF of this fixture, lines counted per region).
      const powerpointLines = [
        { slide: 1, region: "body", lines: 1 },
        { slide: 2, region: "body", lines: 1 },
        { slide: 3, region: "body", lines: 1 },
        { slide: 4, region: "body", lines: 2 },
        { slide: 5, region: "statement", lines: 1 },
      ];
      const { out, stderr } = buildCopy(join(fixtures, "text-fit-near-break.md"), "near-break");
      expect(stderr).toBe("");
      const pkg = readPackage(join(out, "source.pptx"));
      for (const slide of slideParts(pkg)) {
        // PowerPoint kerns a run only from its kern size up (hundredths of a point); Chrome kerns every size.
        for (const [, attrs] of pkg[slide]!.matchAll(/<a:rPr\b([^>]*)>/g)) expect({ slide, kern: attrs!.match(/\bkern="(\d+)"/)?.[1] }).toEqual({ slide, kern: "100" });
      }
      const pdf = await getDocumentProxy(new Uint8Array(readFileSync(join(out, "source.pdf"))));
      const chromeLines = [];
      for (const { slide, region } of powerpointLines) {
        const page = await pdf.getPage(slide);
        const height = page.getViewport({ scale: 1 }).height;
        const items = (await page.getTextContent()).items.filter((item) => "str" in item && item.str.trim() !== "") as { transform: number[]; str: string }[];
        // The statement region spans stage y 200 to 640 and the body region 700 to 960 (of 1080): one distinct baseline per line.
        const inRegion = items.filter((item) => {
          const y = (height - item.transform[5]!) / height;
          return region === "statement" ? y < 670 / 1080 : y > 670 / 1080;
        });
        chromeLines.push({ slide, region, lines: new Set(inRegion.map((item) => Math.round(item.transform[5]!))).size });
        // D87: the deck drops the soft hyphens, so neither Chrome nor PowerPoint breaks there: no printed hyphen.
        if (slide === 4) expect(inRegion.map((item) => item.str).join("")).not.toMatch(/[-\u2010]/);
      }
      expect(chromeLines).toEqual(powerpointLines);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "D87: a soft hyphen in a long word at a slide line end is dropped: no U+00AD in the PowerPoint text, Chrome moves the whole word, and the text fit check passes",
    async () => {
      // Line 2 is nearly full: a break at a soft hyphen (as PowerPoint 16.115 makes
      // one) would give 2 lines, the whole word moved gives 3 (#61 review).
      const shy = "\u00ad";
      const body = `the north lantern burned every night of the quarter while the keeper kept watch over the harbour and the harbour${shy}master${shy}ship${shy}wright${shy}ings at dawn and at dusk in every season of the year when the boats came home late with the catch of the.`;
      const run = buildDeck("shy-line-end", statementSlide("A soft hyphen at a line end.", body));
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const pkg = readPackage(join(run.out, "source.pptx"));
      expect(pkg["ppt/slides/slide1.xml"]!).not.toContain(shy);
      expect(regionText(pkg, 1, "body")).toEqual([body.replaceAll(shy, "")]);
      const page = await (await getDocumentProxy(new Uint8Array(readFileSync(join(run.out, "source.pdf"))))).getPage(1);
      const text = (await page.getTextContent()).items.map((item) => ("str" in item ? item.str : "")).join("");
      expect(text).toContain("harbourmastershipwrightings");
      expect(text).not.toMatch(/[-\u2010\u00ad]/);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "D123: a role of weight 600 is bold in every run of its region, a role of weight 500 is regular, and markdown bold stays bold in any role",
    () => {
      // A Gulf copy whose title role (the statement region) is 600 and whose body role is 500.
      const style = join(workDir, "styles", "weights");
      cpSync(join(gulfStyle, ".."), style, { recursive: true });
      const data = JSON.parse(readFileSync(join(style, "style.json"), "utf8")) as { roles: Record<string, { weight: number }> };
      data.roles.title!.weight = 600;
      data.roles.body!.weight = 500;
      writeFileSync(join(style, "style.json"), JSON.stringify(data, null, 2));
      const run = buildDeck("weights", statementSlide("The north *lantern* burned.", "Nine **hours** on each fill."), "--style", style);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const slide = readPackage(join(run.out, "source.pptx"))["ppt/slides/slide1.xml"]!;
      const runs = (region: string) => {
        const sp = [...slide.matchAll(/<p:sp>([\s\S]*?)<\/p:sp>/g)].map(([, s]) => s!).find((s) => s.includes(`name="${region}"`))!;
        return [...sp.matchAll(/<a:r>([\s\S]*?)<\/a:r>/g)].map(([, r]) => ({ text: r!.match(/<a:t>([^<]*)<\/a:t>/)![1], bold: /<a:rPr\b[^>]*\bb="1"/.test(r!) }));
      };
      expect(runs("statement")).toEqual([
        { text: "The north ", bold: true },
        { text: "lantern", bold: true },
        { text: " burned.", bold: true },
      ]);
      expect(runs("body")).toEqual([
        { text: "Nine ", bold: false },
        { text: "hours", bold: true },
        { text: " on each fill.", bold: false },
      ]);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "D123, D42: bold body text is measured with the bold face: a Gulf body line that fits in the regular face and not in bold passes the text fit check",
    () => {
      // In the Gulf body box this line is 99.2 % of the width in the regular
      // face and 100.9 % in the bold face (weight 700), which Chrome draws for
      // markdown bold: 2 lines in Chrome. Measured with the regular face, the
      // prediction gives 1 line and the text fit check fails.
      const line = "Nine hours on each full fill of oil with the wick trimmed twice a night and the glass cleaned of soot each morning by the dawn.";
      const run = buildDeck("bold-body", statementSlide("The north lantern.", `**${line}**`));
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "D87: a report page keeps its soft hyphens: a word longer than the line breaks at one, with a printed hyphen",
    async () => {
      const dir = join(workDir, "report-shy");
      mkdirSync(dir, { recursive: true });
      const source = join(dir, "source.md");
      // One word of 30 parts, each joined by a soft hyphen: wider than the text column.
      const word = Array.from({ length: 30 }, () => "harbour").join("\u00ad");
      writeFileSync(source, readFileSync(reportSource, "utf8").replace("This invented review follows", `${word} This invented review follows`));
      const run = folio("build", source);
      expect(run.exitCode).toBe(0);
      const page = await (await getDocumentProxy(new Uint8Array(readFileSync(join(dir, "source", "source.pdf"))))).getPage(1);
      const text = (await page.getTextContent()).items.map((item) => ("str" in item ? item.str : "")).join("");
      expect(text).toMatch(/harbour[-\u2010]/);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "D87, #72: a soft hyphen in a data file value on a slide is dropped: the deck builds, and neither the HTML nor the PowerPoint file holds U+00AD",
    () => {
      const dir = join(workDir, "data-shy");
      mkdirSync(dir, { recursive: true });
      const shy = "\u00ad";
      // The same nearly full line 2 as the deck source case: a break at a soft hyphen would change the line count.
      const word = `harbour${shy}master${shy}ship${shy}wright${shy}ings`;
      const lead = "the north lantern burned every night of the quarter while the keeper kept watch over the harbour and the";
      const tail = "at dawn and at dusk in every season of the year when the boats came home late with the catch of the.";
      writeFileSync(join(dir, "numbers.yaml"), `word: "${word}"\nnights: "214"\nchange: "light${shy}house nights"\n`);
      const stats = "```stat-row\nitems:\n  - value: !data nights\n    label: Nights lit\n    caption: !data change\n```";
      const slides = statementSlide("A soft hyphen from a data file.", `${lead} :data[word] ${tail}`) + `::slide{layout="statement"}\n\n:::statement\n${stats}\n:::\n`;
      const source = join(dir, "source.md");
      writeFileSync(source, `---\ntype: deck\nstyle: gulf\ntitle: Harbour\ndate: 2026-11-13\nstatus: draft\nconfidentiality: Internal\ndata: numbers.yaml\n---\n\n${slides}`);
      const run = folio("build", source);
      expect(run.stderr).not.toMatch(/text parity|text fit|error/i);
      expect(run.exitCode).toBe(0);
      const out = join(dir, "source");
      expect(readFileSync(join(out, "source.html"), "utf8")).not.toContain(shy);
      const pkg = readPackage(join(out, "source.pptx"));
      for (const slide of [1, 2]) expect(pkg[`ppt/slides/slide${slide}.xml`]!).not.toContain(shy);
      expect(regionText(pkg, 1, "body")).toEqual([`${lead} harbourmastershipwrightings ${tail}`]);
      expect(regionText(pkg, 2, "statement").join(" ")).toContain("lighthouse nights");
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "D87, #72: a report page keeps the soft hyphens of a data file value: a word longer than the line breaks at one, with a printed hyphen",
    async () => {
      const dir = join(workDir, "report-data-shy");
      mkdirSync(dir, { recursive: true });
      // One word of 30 parts, each joined by a soft hyphen: wider than the text column.
      writeFileSync(join(dir, "numbers.yaml"), `word: "${Array.from({ length: 30 }, () => "harbour").join("\u00ad")}"\n`);
      const source = join(dir, "source.md");
      writeFileSync(source, readFileSync(reportSource, "utf8").replace("---\n", "---\ndata: numbers.yaml\n").replace("This invented review follows", ":data[word] This invented review follows"));
      const run = folio("build", source);
      expect(run.exitCode).toBe(0);
      const page = await (await getDocumentProxy(new Uint8Array(readFileSync(join(dir, "source", "source.pdf"))))).getPage(1);
      const text = (await page.getTextContent()).items.map((item) => ("str" in item ? item.str : "")).join("");
      expect(text).toMatch(/harbour[-\u2010]/);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "D87, #72: two data file keys that differ only by a soft hyphen fail a deck build, naming the data file and both keys",
    () => {
      const dir = join(workDir, "data-shy-keys");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "numbers.yaml"), 'season:\n  ab: "plain key"\n  a\u00adb: "shy key"\n');
      const source = join(dir, "source.md");
      writeFileSync(source, `---\ntype: deck\nstyle: gulf\ntitle: Harbour\ndate: 2026-11-13\nstatus: draft\nconfidentiality: Internal\ndata: numbers.yaml\n---\n\n${statementSlide("Two keys.", "The value is :data[season.ab].")}`);
      const run = folio("build", source);
      expect(run.exitCode).not.toBe(0);
      expect(run.stderr).toContain("numbers.yaml");
      expect(run.stderr).toContain('"season.ab"');
      expect(run.stderr).toContain('"season.a\\u00adb"');
      expect(existsSync(join(dir, "source"))).toBe(false);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a link to an anchor in the document is written as its text with no link; a web link keeps its target",
    () => {
      const run = buildDeck("anchor", statementSlide("The north lantern.", "Back to [the start](#top), or read [the log](https://example.com/log)."));
      expect(run.exitCode).toBe(0);
      const xml = readPackage(join(run.out, "source.pptx"));
      const slide = xml["ppt/slides/slide1.xml"]!;
      const links = [...slide.matchAll(/<a:r>(?:(?!<\/a:r>)[\s\S])*?<a:hlinkClick r:id="([^"]*)"(?:(?!<\/a:r>)[\s\S])*?<a:t>([^<]*)<\/a:t>/g)].map(([, id, text]) => ({ text, target: xml["ppt/slides/_rels/slide1.xml.rels"]!.match(new RegExp(`Id="${id}"[^>]*Target="([^"]*)"`))?.[1] }));
      expect(links).toEqual([{ text: "the log", target: "https://example.com/log" }]);
      expect(regionText(xml, 1, "body")).toEqual(["Back to the start, or read the log."]);
    },
    BUILD_TIMEOUT_MS,
  );
  test(
    "a stat row with fill, lead and caption keeps its label, number and caption in the PowerPoint text and none of the fill or lead words",
    () => {
      const stats = "```stat-row\nitems:\n  - label: Visits\n    value: \"48,200\"\n    caption: up on last year\n    fill: panel\n    lead: true\n  - label: Wait\n    value: 19 min\n    caption: down from 27\n    fill: tile\n    lead: false\n```";
      // The statement region is tall enough for two lead tiles; Gulf draws the tiles variant: label, number, caption.
      const run = buildDeck("stat-row-fields", `::slide{layout="statement"}\n\n:::statement\n${stats}\n:::\n`);
      expect(run.stderr).toMatch(/the PowerPoint file holds this stat-row as plain text\n$/);
      expect(run.exitCode).toBe(0);
      const text = regionText(readPackage(join(run.out, "source.pptx")), 1, "statement");
      expect(text).toEqual(["Visits 48,200 up on last year", "Wait 19 min down from 27"]);
      for (const word of ["panel", "tile", "true", "false"]) expect(text.join(" ")).not.toContain(word);
    },
    BUILD_TIMEOUT_MS,
  );
});
