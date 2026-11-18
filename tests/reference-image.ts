// T5: every component is built in every designed style and compared with a
// stored reference image. T1: the fixture is built with `folio build` as a
// subprocess and only the page images it writes are read.
//
// Use, one line per fixture, inside a test with a build timeout:
//
//   expectReferenceImages("card-grid/five-cards", "card-grid-five-cards-gulf");
//   expectReferenceImages("card-grid/five-cards", "card-grid-five-cards-harbour", { style: HARBOUR });
//
// The first argument is the fixture under tests/fixtures/ without ".md"; the
// second names the stored images: tests/reference/<name>-page-<n>.png, one per
// page. Every page is compared pixel by pixel with no tolerance: two builds of
// one fixture on one commit write the same bytes on this Mac (ticket #58
// measured it in Gulf and Harbour). A failure names the fixture, the page and
// the count of differing pixels, and writes a difference image to a temporary
// folder: differing pixels red on a faded copy of the stored image.
//
// A normal test run never writes a stored image. To write or update one on
// purpose, set FOLIO_UPDATE_REFERENCE=1 for one test file:
//
//   FOLIO_UPDATE_REFERENCE=1 heavy -- bun test tests/card-grid.test.ts
//
// Then look at the new images before you commit them.
import { expect } from "bun:test";
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { crc32, deflateSync, inflateSync } from "node:zlib";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures");
export const REFERENCE_DIR = join(import.meta.dir, "reference");
const UPDATE = process.env.FOLIO_UPDATE_REFERENCE === "1";

/** A decoded image, four bytes (red, green, blue, alpha) per pixel. */
export type Image = { width: number; height: number; rgba: Buffer; rgb(x: number, y: number): string };

/**
 * Decodes an 8-bit RGB or RGBA PNG without interlace (the PNG specification,
 * sections 11.2.2 and 9: chunks, zlib data, one filter byte per row).
 */
export function decodePng(path: string): Image {
  const data = readFileSync(path);
  let offset = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat: Buffer[] = [];
  while (offset < data.length) {
    const length = data.readUInt32BE(offset);
    const type = data.toString("ascii", offset + 4, offset + 8);
    const body = data.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const [depth, colourType, interlace] = [body[8], body[9], body[12]];
      if (depth !== 8 || interlace !== 0 || (colourType !== 2 && colourType !== 6)) throw new Error(`unsupported PNG: depth ${depth}, colour type ${colourType}, interlace ${interlace}`);
      channels = colourType === 6 ? 4 : 3;
    }
    if (type === "IDAT") idat.push(body);
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let i = 0; i < stride; i++) {
      const value = raw[y * (stride + 1) + 1 + i] ?? 0;
      const a = i >= channels ? (pixels[y * stride + i - channels] ?? 0) : 0;
      const b = y > 0 ? (pixels[(y - 1) * stride + i] ?? 0) : 0;
      const c = y > 0 && i >= channels ? (pixels[(y - 1) * stride + i - channels] ?? 0) : 0;
      let predictor = 0;
      if (filter === 1) predictor = a;
      else if (filter === 2) predictor = b;
      else if (filter === 3) predictor = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
        predictor = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      pixels[y * stride + i] = (value + predictor) & 0xff;
    }
  }
  const rgba = Buffer.alloc(width * height * 4, 0xff);
  for (let p = 0; p < width * height; p++) pixels.copy(rgba, p * 4, p * channels, p * channels + channels);
  const hex = (n: number) => n.toString(16).padStart(2, "0");
  return {
    width,
    height,
    rgba,
    rgb: (x, y) => {
      const at = (y * width + x) * 4;
      return `#${hex(rgba[at] ?? 0)}${hex(rgba[at + 1] ?? 0)}${hex(rgba[at + 2] ?? 0)}`;
    },
  };
}

/** Encodes 8-bit RGBA pixels as a PNG with no row filter (the PNG specification, section 5). */
export function encodePng(width: number, height: number, rgba: Buffer): Buffer {
  const chunk = (type: string, body: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length, 0);
    head.write(type, 4, "ascii");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
    return Buffer.concat([head, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 6, 0, 0, 0], 8); // depth 8, colour type 6 (RGBA), no interlace
  const rows = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) rgba.copy(rows, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([signature, chunk("IHDR", ihdr), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

/**
 * A deck build prints a notice for each region block that its PowerPoint file
 * holds only as plain text (src/deck-pptx.ts); a page image build allows those
 * lines and no other stderr.
 */
const PLAIN_TEXT_NOTICE = /^folio: .+:\d+: slide \d+: region "[^"]+": the PowerPoint file holds this [\w-]+ as plain text$/;

/** Builds a source file with `folio build` and returns its page images in page order. */
export function buildSource(source: string, options: { style?: string } = {}): string[] {
  const args = options.style === undefined ? [] : ["--style", options.style];
  const run = Bun.spawnSync(["bun", cli, "build", source, ...args], { stdout: "pipe", stderr: "pipe" });
  expect(run.stderr.toString().split("\n").filter((line) => line !== "" && !PLAIN_TEXT_NOTICE.test(line))).toEqual([]);
  expect(run.exitCode).toBe(0);
  const out = source.replace(/\.md$/, "");
  return readdirSync(out)
    .filter((file) => file.endsWith(".png"))
    .sort()
    .map((file) => join(out, file));
}

/** The stored reference images of a name, in page order. */
function storedImages(reference: string, referenceDir: string): string[] {
  const prefix = `${reference}-page-`;
  return readdirSync(referenceDir)
    .flatMap((file) => {
      const match = file.startsWith(prefix) ? /^(\d+)\.png$/.exec(file.slice(prefix.length)) : null;
      return match === null ? [] : [{ page: Number(match[1]), path: join(referenceDir, file) }];
    })
    .sort((a, b) => a.page - b.page)
    .map((entry) => entry.path);
}

/**
 * Counts the pixels that differ between two images of one size and, when any
 * differ, writes a difference image to the path diffPath gives. Undefined when
 * the sizes differ.
 */
function compareImages(built: Image, stored: Image, diffPath: () => string): { differing: number; diffImage: string } | undefined {
  if (built.width !== stored.width || built.height !== stored.height) return undefined;
  const diff = Buffer.alloc(stored.rgba.length);
  let differing = 0;
  for (let at = 0; at < stored.rgba.length; at += 4) {
    const same = stored.rgba.readUInt32BE(at) === built.rgba.readUInt32BE(at);
    if (!same) differing++;
    // Same pixel: the stored grey value faded to a quarter. Differing pixel: red.
    const grey = ((stored.rgba[at] ?? 0) + (stored.rgba[at + 1] ?? 0) + (stored.rgba[at + 2] ?? 0)) / 3;
    const faded = 255 - Math.round((255 - grey) / 4);
    diff.set(same ? [faded, faded, faded, 255] : [255, 0, 0, 255], at);
  }
  if (differing === 0) return { differing, diffImage: "" };
  const path = diffPath();
  writeFileSync(path, encodePng(stored.width, stored.height, diff));
  return { differing, diffImage: path };
}

/**
 * Compares built page images with the stored images of a reference name and
 * returns one message per failing page; an empty list is a match.
 */
export function compareWithReference(fixture: string, pages: string[], reference: string, referenceDir: string = REFERENCE_DIR): string[] {
  const stored = storedImages(reference, referenceDir);
  if (stored.length === 0) return [`${fixture}: no stored reference image ${join(referenceDir, `${reference}-page-1.png`)}; write it with FOLIO_UPDATE_REFERENCE=1`];
  if (stored.length !== pages.length) return [`${fixture}: ${pages.length} pages built, ${stored.length} stored for ${reference}`];
  let diffDir: string | undefined;
  const failures: string[] = [];
  for (const [i, page] of pages.entries()) {
    const built = decodePng(page);
    const expected = decodePng(stored[i] ?? "");
    const label = `${fixture}: page ${i + 1}`;
    const result = compareImages(built, expected, () => {
      diffDir ??= mkdtempSync(join(tmpdir(), "folio-reference-diff-"));
      return join(diffDir, `${reference}-page-${i + 1}-diff.png`);
    });
    if (result === undefined) failures.push(`${label}: built ${built.width}x${built.height} pixels, stored ${expected.width}x${expected.height}`);
    else if (result.differing > 0) failures.push(`${label}: ${result.differing} pixels differ from ${stored[i]}; difference image ${result.diffImage}`);
  }
  return failures;
}

/** Writes built page images as the stored images of a reference name, replacing the old pages. */
function updateReference(pages: string[], reference: string): void {
  mkdirSync(REFERENCE_DIR, { recursive: true });
  for (const old of storedImages(reference, REFERENCE_DIR)) unlinkSync(old);
  for (const [i, page] of pages.entries()) copyFileSync(page, join(REFERENCE_DIR, `${reference}-page-${i + 1}.png`));
}

/**
 * Builds a fixture and expects every page image to equal its stored reference
 * image. With FOLIO_UPDATE_REFERENCE=1 it writes the stored images instead.
 */
export function expectReferenceImages(fixture: string, reference: string, options: { style?: string; beside?: readonly string[] } = {}): void {
  const dir = mkdtempSync(join(tmpdir(), "folio-reference-build-"));
  try {
    // The source keeps its fixture folder, and each fixture folder in beside is copied next to it, so a relative path in its front matter (such as a kit) resolves.
    const source = join(dir, dirname(fixture), `${basename(fixture)}.md`);
    mkdirSync(dirname(source), { recursive: true });
    for (const folder of options.beside ?? []) cpSync(join(fixtures, folder), join(dir, folder), { recursive: true });
    copyFileSync(join(fixtures, `${fixture}.md`), source);
    const pages = buildSource(source, { style: options.style });
    if (UPDATE) updateReference(pages, reference);
    else expect(compareWithReference(fixture, pages, reference)).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
