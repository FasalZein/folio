// T1, T4: the command is the test seam. These tests run `folio build` on deck
// and report sources and read the PowerPoint file as a package (a zip of XML
// parts): the theme, the master, the layouts and the slides (D41). LibreOffice
// (`soffice`) must be installed: one test converts the file to a PDF.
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
const BUILD_TIMEOUT_MS = 90_000;
const SOFFICE_TIMEOUT_MS = 120_000;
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

/** D76: the only literal colours a layout or slide part may hold: the style's status and evidence values. */
function fixedColourValues(style: StyleFile): Set<string> {
  return new Set(Object.entries(style.roles).filter(([name]) => /^(status|evidence)-/.test(name)).map(([, value]) => `<a:srgbClr val="${(value as string).slice(1).toUpperCase()}"/>`));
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

  test("the layout and slide parts hold no literal colour but a status or evidence value of the style, and no literal font name", () => {
    for (const [pkg, style] of [[gulfPkg, gulfStyle], [harbourPkg, join(harbourStyle, "style.json")]] as const) {
      const allowed = fixedColourValues(readStyle(style));
      const parts = [...partsMatching(pkg, LAYOUT_PART), ...partsMatching(pkg, SLIDE_PART)];
      expect(parts.length).toBe(2 + SLIDES);
      for (const part of parts) {
        const xml = pkg[part]!;
        expect({ part, colours: literalColours(xml).filter((colour) => !allowed.has(colour)) }).toEqual({ part, colours: [] });
        const faces = [...xml.matchAll(/<a:(?:latin|ea|cs|sym)\b[^>]*typeface="([^"]*)"/g)].map(([, face]) => face!);
        expect({ part, faces: faces.filter((face) => !face.startsWith("+")) }).toEqual({ part, faces: [] });
        // Text uses the theme fonts by reference.
        expect(faces.length).toBeGreaterThan(0);
      }
    }
  });

  test("D42, D73: every text body has autofit off and zero insets; each run has its role size times the slide type scale and line spacing in points", () => {
    for (const [pkg, stylePath] of [[gulfPkg, gulfStyle], [harbourPkg, join(harbourStyle, "style.json")]] as const) {
      const style = readStyle(stylePath);
      const typeRole = (name: string) => style.roles[name] as unknown as { size: string; "line-height": number };
      const bodyPt = Number(typeRole("body").size.replace(/pt$/, ""));
      const scale = style.roles["slide-type-scale"] as unknown as number;
      // A role size is in pt or in rem; rem is the print body size.
      const sizePt = (role: string) => {
        const size = typeRole(role).size;
        return (size.endsWith("rem") ? Number(size.slice(0, -3)) * bodyPt : Number(size.replace(/pt$/, ""))) * scale;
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
            expect(spacing).toBeCloseTo(sizePt(role) * typeRole(role)["line-height"], 1);
          }
        }
      }
    }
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

  // T4: the build runs the text parity check on the package it writes, so no
  // source reaches a package whose text differs from its PDF. This test calls
  // the check directly on a changed copy of a built package for that reason.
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
    "D42, T4: a text box that wraps to more lines in Chrome than its font file predicts for PowerPoint fails the text fit check; nothing is written",
    () => {
      // Letter tracking on the body role widens the text in Chrome; the
      // PowerPoint file does not carry tracking, so the body box wraps differently.
      const style = join(workDir, "styles", "tracked");
      cpSync(harbourStyle, style, { recursive: true });
      const data = JSON.parse(readFileSync(join(style, "style.json"), "utf8")) as { roles: Record<string, { tracking: string }> };
      data.roles.body!.tracking = "0.5em";
      writeFileSync(join(style, "style.json"), JSON.stringify(data, null, 2));
      const dir = join(workDir, "tracked");
      mkdirSync(dir, { recursive: true });
      const source = join(dir, "source.md");
      const body = "Nine hours on each full fill of oil, with the wick trimmed twice a night, and the glass cleaned of soot each morning by the keeper.";
      writeFileSync(source, readFileSync(join(fixtures, "three-slides.md"), "utf8").replace("Nine hours on each full fill of oil, with the wick trimmed twice a night.", body));
      const run = folio("build", source, "--style", style);
      expect(run.exitCode).toBe(1);
      // The deck has a callout written as plain text; a build that writes nothing names no such notice (#40 review).
      expect(run.stderr).toMatch(/^folio: build check "text fit" failed: slide 2: region "body" has (\d+) lines in the Chrome render, but the font file predicts 2 lines in PowerPoint\n$/);
      expect(Number(run.stderr.match(/has (\d+) lines/)![1])).toBeGreaterThan(2);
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

  test("a style whose slide text uses a third font fails, naming the role and the theme font; nothing is written", () => {
    const style = join(workDir, "styles", "third-font");
    cpSync(harbourStyle, style, { recursive: true });
    const data = JSON.parse(readFileSync(join(style, "style.json"), "utf8")) as { name: string; fonts: { family: string }[]; roles: Record<string, { family: string }> };
    // A second family name for the same font file: the display role no longer uses the heading font.
    data.fonts.push({ ...data.fonts[0]!, family: "Harbour Display" });
    data.roles.display!.family = "Harbour Display";
    writeFileSync(join(style, "style.json"), JSON.stringify(data, null, 2));
    const dir = join(workDir, "third-font");
    mkdirSync(dir, { recursive: true });
    const source = join(dir, "source.md");
    copyFileSync(join(fixtures, "three-slides.md"), source);
    const run = folio("build", source, "--style", style);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toBe(`folio: style ${data.name}: role display uses the font "Harbour Display", but the PowerPoint heading font is "Space Mono" (from role title); a slide can use only those two\n`);
    expect(existsSync(join(dir, "source"))).toBe(false);
  });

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
});
