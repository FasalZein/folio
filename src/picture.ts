import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import type { Element } from "hast";
import type { Image, Nodes, Paragraph, Root } from "mdast";
import type { SourceLocation } from "./components/check";
import { builtTypeNames } from "./document-types";
import type { GridBox } from "./slide-layouts";

// D109, D111: a picture is a Markdown image on its own line in a document
// body: ![description](path "Caption"). The path is relative to the source
// file and names a PNG or JPEG file. A build loads nothing from files at print
// time (src/offline-page.ts), so the check reads the file and the page holds
// it as a data: URL. The description is the alt text, which Chrome writes into
// the tagged PDF as the figure's alternative text; the title prints as the
// caption under the picture. A document title rejects images
// (src/source-addresses.ts). D110, D111: on a deck a picture stands alone in a
// slide region and shows whole inside it (checkSlidePictures, containedBox).

/** The source form of a picture, as help text and in reasons. */
export const PICTURE_FORM = '![description](path "Caption")';

/** One located picture problem: "file:line: reason". */
export type PictureProblem = SourceLocation & { reason: string };

/** The file formats a picture may have, told apart by their first bytes, not by the file name. */
const FORMATS = [
  { mime: "image/png", signature: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { mime: "image/jpeg", signature: [0xff, 0xd8, 0xff] },
] as const;

type PictureMime = (typeof FORMATS)[number]["mime"];

/** The built document types with pages, which take a picture in the column: every one but the deck. Written for help text: "report, one-pager". */
export const PICTURE_PAGE_TYPES = builtTypeNames().filter((name) => name !== "deck").join(", ");

/** Speaker notes are plain text (D11), so they hold no picture. */
export const NOT_IN_NOTES = { rejected: "speaker notes are plain text and hold no picture: put the picture in a slide region" } as const;
/** A document title is a heading, which holds no picture. */
export const NOT_IN_TITLE = { rejected: `a picture stands alone on its own line in the document body, not in the title: write it as ${PICTURE_FORM}` } as const;

const PLACE_REASON = `a picture stands alone on its own line in the document body, not in running text, a heading, a list, a table, a quote, a note or a component: write it as ${PICTURE_FORM}`;
const REFERENCE_REASON = `write a picture with its path in place, as ${PICTURE_FORM}; the reference form ![description][name] is not read`;
const ADDRESS_REASON = "a picture is a PNG or JPEG file named by a path relative to the source file; a build loads nothing from the network or from other addresses";
const DESCRIPTION_REASON = `the description is empty: write a short description of the picture between the brackets (${PICTURE_FORM}); it is the alternative text in the PDF`;
const FORMAT_REASON = "the file is not a PNG or JPEG file: a picture is a PNG or JPEG file";
const SIZE_REASON = "the file header gives no picture size: save the picture again as a PNG or JPEG file";
const SLIDE_ALONE_REASON = "a picture on a slide stands alone in its region: move the other blocks of the region to another region or slide";
const SLIDE_CAPTION_REASON = 'a picture in a slide region takes no caption yet: remove the "Caption" text, or write it in another region';

/** A URL scheme such as http: or data:. A file path has none. */
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** The format of the file bytes, or undefined when they are not a PNG or JPEG file. */
function mimeOf(bytes: Uint8Array): PictureMime | undefined {
  return FORMATS.find(({ signature }) => signature.every((byte, i) => bytes[i] === byte))?.mime;
}

/** A checked picture: its file as a data: URL, its size in pixels, its description and its caption. */
export type Picture = { src: string; width: number; height: number; description: string; caption: string | undefined };

declare module "mdast" {
  interface ParagraphData {
    /** The checked picture a paragraph holds alone (checkPictures): a deck renderer places it from this. */
    picture?: Picture;
  }
}

/** The PNG IHDR chunk: width and height as 4-byte numbers from byte 16. */
const PNG_SIZE_AT = 16;
/** The JPEG start-of-frame markers that carry the frame size (C0 to CF, less DHT C4, JPG C8 and DAC CC). */
const JPEG_FRAME = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

/**
 * The size of a PNG or JPEG file in pixels, read from its header, or
 * undefined when the header holds none. A JPEG's EXIF orientation is not read:
 * a rotated camera file is placed by its stored size (revisit when an owner
 * picture shows it).
 */
function pixelSize(bytes: Buffer, mime: PictureMime): { width: number; height: number } | undefined {
  if (mime === "image/png") return bytes.length < PNG_SIZE_AT + 8 ? undefined : { width: bytes.readUInt32BE(PNG_SIZE_AT), height: bytes.readUInt32BE(PNG_SIZE_AT + 4) };
  let at = 2;
  while (at + 9 <= bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1]!;
    if (JPEG_FRAME.has(marker)) return { width: bytes.readUInt16BE(at + 7), height: bytes.readUInt16BE(at + 5) };
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  return undefined;
}

/** The picture an image node names, or the reason it cannot build. sourceDir is the folder of the source file. */
function readPicture(image: Image, sourceDir: string): Picture | string {
  if (SCHEME.test(image.url)) return ADDRESS_REASON;
  const description = (image.alt ?? "").trim();
  if (description === "") return DESCRIPTION_REASON;
  const path = resolve(sourceDir, filePath(image.url));
  if (!existsSync(path) || !statSync(path).isFile()) return `no file at ${path}: the path is relative to the source file`;
  let bytes: Buffer;
  try {
    bytes = readFileSync(path);
  } catch (error) {
    // The file exists but cannot be read (no permission, a lock).
    return `the file at ${path} cannot be read: ${(error as Error).message}`;
  }
  const mime = mimeOf(bytes);
  if (mime === undefined) return FORMAT_REASON;
  const size = pixelSize(bytes, mime);
  if (size === undefined || size.width === 0 || size.height === 0) return SIZE_REASON;
  const caption = image.title?.trim();
  return { src: `data:${mime};base64,${bytes.toString("base64")}`, ...size, description, caption: caption === "" ? undefined : caption };
}

/**
 * The file path an image address names. The parser leaves a written
 * percent-escape (%20) in the address; a % that starts no escape (100%.png,
 * %FF.png) is part of the file name as written.
 */
function filePath(url: string): string {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
}

/** The HTML of a picture: the figure the paragraph becomes, with the caption under the picture. */
function figureChildren(picture: Picture): Element[] {
  const img: Element = { type: "element", tagName: "img", properties: { src: picture.src, alt: picture.description }, children: [] };
  if (picture.caption === undefined) return [img];
  return [img, { type: "element", tagName: "figcaption", properties: {}, children: [{ type: "text", value: picture.caption }] }];
}

/** The one image of a paragraph that holds nothing else. */
function loneImage(node: Paragraph): Image | undefined {
  const [only] = node.children;
  return node.children.length === 1 && only?.type === "image" ? only : undefined;
}

/**
 * Checks every image in a document body and turns each picture into a figure
 * in place: a paragraph of the body that holds only one image becomes a
 * figure holding the picture and its caption. Any other image, and every
 * reference image, is a problem at its source line.
 */
export function checkPictures(tree: Root, file: string, sourceDir: string): PictureProblem[] {
  const problems: PictureProblem[] = [];
  const report = (node: Nodes, reason: string) => problems.push({ file, line: node.position?.start.line ?? 1, reason });
  const named = (node: Image) => `picture "${node.url}"`;
  for (const node of tree.children) {
    if (node.type !== "paragraph") continue;
    const image = loneImage(node);
    if (image === undefined) continue;
    const picture = readPicture(image, sourceDir);
    if (typeof picture === "string") {
      report(image, `${named(image)}: ${picture}`);
    } else {
      // mdast-util-to-hast writes a node with hName and hChildren as that element.
      node.data = { ...node.data, hName: "figure", hProperties: {}, hChildren: figureChildren(picture), picture };
    }
    // The image is read; the walk below reports only the images left in other places.
    node.children = [];
  }
  const visit = (node: Nodes): void => {
    if (node.type === "image") report(node, `${named(node)}: ${PLACE_REASON}`);
    if (node.type === "imageReference") report(node, `picture [${node.label ?? node.identifier}]: ${REFERENCE_REASON}`);
    if ("children" in node) node.children.forEach(visit);
  };
  visit(tree);
  return problems;
}

/** The checked picture a block holds, or undefined. */
export const pictureOf = (block: Nodes): Picture | undefined => (block.type === "paragraph" ? block.data?.picture : undefined);

/**
 * D110: the pictures of one slide region (its blocks), checked and turned into
 * figures as on a page. A picture stands alone in its region, so the region
 * shows it whole (D111) and its placeholder is dropped in PowerPoint (#63).
 * A slide picture has no caption yet: the image layouts (#103) give a
 * caption region.
 */
export function checkSlidePictures(blocks: Root["children"], file: string, sourceDir: string): PictureProblem[] {
  const problems = checkPictures({ type: "root", children: blocks }, file, sourceDir);
  if (problems.length > 0) return problems;
  const at = (node: Nodes, reason: string) => ({ file, line: node.position?.start.line ?? 1, reason });
  const pictures = blocks.filter((block) => pictureOf(block) !== undefined);
  return pictures.flatMap((block) => {
    const named = `picture "${pictureOf(block)!.description}"`;
    if (blocks.length > 1) return [at(block, `${named}: ${SLIDE_ALONE_REASON}`)];
    return pictureOf(block)!.caption === undefined ? [] : [at(block, `${named}: ${SLIDE_CAPTION_REASON}`)];
  });
}

/** D111: the box of a whole picture inside a region box: as large as fits, with its proportions, centred. */
export function containedBox(picture: Pick<Picture, "width" | "height">, region: GridBox): GridBox {
  const scale = Math.min(region.width / picture.width, region.height / picture.height);
  const width = picture.width * scale;
  const height = picture.height * scale;
  return { x: region.x + (region.width - width) / 2, y: region.y + (region.height - height) / 2, width, height };
}
