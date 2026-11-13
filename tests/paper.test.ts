// Ticket #24 (D8, D23, D27): the paper role of the style covers every page to
// all four edges, the page margins included, so the page furniture in the
// margin boxes sits on paper. T1: `folio build` runs as a subprocess on
// fixture sources and the test reads only the page images it writes.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures");
const harbour = join(fixtures, "styles", "harbour");
const BUILD_TIMEOUT_MS = 90_000;
// src/page-images.ts draws page images at 150 dots per inch.
const PX_PER_MM = 150 / 25.4;

type Roles = Record<string, string>;
const roles: Roles = JSON.parse(readFileSync(join(harbour, "style.json"), "utf8")).roles;

/**
 * A deck build prints a notice for each region block that its PowerPoint file
 * holds only as plain text (src/deck-pptx.ts). Any other stderr line fails.
 */
const PLAIN_TEXT_NOTICE = /^folio: .+:\d+: slide \d+: region "[^"]+": the PowerPoint file holds this [\w-]+ as plain text$/;
function expectOnlyPlainTextNotices(stderr: string): void {
  for (const line of stderr.split("\n").filter((l) => l !== "")) expect(line).toMatch(PLAIN_TEXT_NOTICE);
}

let workDir: string;
beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-paper-"));
});
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

type Image = { width: number; height: number; rgb(x: number, y: number): string };

/**
 * Decodes an 8-bit RGB or RGBA PNG without interlace (the PNG specification,
 * sections 11.2.2 and 9: chunks, zlib data, one filter byte per row).
 */
function decodePng(path: string): Image {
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
  const hex = (n: number) => n.toString(16).padStart(2, "0");
  return {
    width,
    height,
    rgb: (x, y) => {
      const at = y * stride + x * channels;
      return `#${hex(pixels[at] ?? 0)}${hex(pixels[at + 1] ?? 0)}${hex(pixels[at + 2] ?? 0)}`;
    },
  };
}

/** A page geometry role (a length in mm) in page image pixels. */
function marginPx(role: string): number {
  const value = roles[role] ?? "";
  const match = /^([\d.]+)mm$/.exec(value);
  if (match === null) throw new Error(`role ${role} is not in mm: ${value}`);
  return Number(match[1]) * PX_PER_MM;
}

/**
 * The pixels the paper must reach: the four corners and, for a page with
 * margins, one point inside each margin, clear of the furniture text (the
 * head and foot points sit near the page edge, the side points mid-page).
 */
function probes(image: Image, margins: boolean): Record<string, [number, number]> {
  const right = image.width - 1;
  const bottom = image.height - 1;
  const corners: Record<string, [number, number]> = { "top-left corner": [0, 0], "top-right corner": [right, 0], "bottom-left corner": [0, bottom], "bottom-right corner": [right, bottom] };
  if (!margins) return corners;
  const midX = Math.round(image.width / 2);
  const midY = Math.round(image.height / 2);
  return {
    ...corners,
    "top margin": [midX, Math.round(marginPx("page-margin-top") / 8)],
    "bottom margin": [midX, bottom - Math.round(marginPx("page-margin-bottom") / 8)],
    "left margin": [Math.round(marginPx("page-margin-left") / 2), midY],
    "right margin": [right - Math.round(marginPx("page-margin-right") / 2), midY],
  };
}

/** Builds a fixture in the Harbour style and returns its page image paths. */
function build(folder: string, name: string): string[] {
  const dir = join(workDir, folder);
  mkdirSync(dir, { recursive: true });
  const source = join(dir, `${name}.md`);
  copyFileSync(join(fixtures, folder, `${name}.md`), source);
  const run = Bun.spawnSync(["bun", cli, "build", source, "--style", harbour], { stdout: "pipe", stderr: "pipe" });
  expectOnlyPlainTextNotices(run.stderr.toString());
  expect(run.exitCode).toBe(0);
  const out = join(dir, name);
  return readdirSync(out)
    .filter((file) => file.endsWith(".png"))
    .sort()
    .map((file) => join(out, file));
}

describe("the paper fills the whole page", () => {
  const paper = (roles.paper ?? "").toLowerCase();
  test("the Harbour paper is not white, so a white margin shows", () => {
    expect(paper).toMatch(/^#[0-9a-f]{6}$/);
    expect(paper).not.toBe("#ffffff");
  });

  for (const [kind, folder, name, margins] of [
    ["report", "report", "report", true],
    ["one-pager", "one-pager", "fits", true],
    ["deck", "deck", "three-slides", false],
  ] as const) {
    test(
      `${kind}: every page image shows the paper at its corners${margins ? " and inside each margin" : ""}`,
      () => {
        const images = build(folder, name);
        expect(images.length).toBeGreaterThan(0);
        const seen: Record<string, string> = {};
        const expected: Record<string, string> = {};
        for (const [i, path] of images.entries()) {
          const image = decodePng(path);
          for (const [where, [x, y]] of Object.entries(probes(image, margins))) {
            seen[`page ${i + 1} ${where}`] = image.rgb(x, y);
            expected[`page ${i + 1} ${where}`] = paper;
          }
        }
        expect(seen).toEqual(expected);
      },
      BUILD_TIMEOUT_MS,
    );
  }
});
