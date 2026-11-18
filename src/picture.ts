import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import type { Element } from "hast";
import type { Image, Nodes, Paragraph, Root } from "mdast";
import type { SourceLocation } from "./components/check";
import { builtTypeNames } from "./document-types";

// D109, D111: a picture is a Markdown image on its own line in a document
// body: ![description](path "Caption"). The path is relative to the source
// file and names a PNG or JPEG file. A build loads nothing from files at print
// time (src/offline-page.ts), so the check reads the file and the page holds
// it as a data: URL. The description is the alt text, which Chrome writes into
// the tagged PDF as the figure's alternative text; the title prints as the
// caption under the picture. A deck and a document title keep rejecting
// images (src/source-addresses.ts) until slides take pictures.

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

/** The built document types whose pages take pictures: every one but the deck, which takes them in a later ticket. Written for help text: "report, one-pager". */
export const PICTURE_PAGE_TYPES = builtTypeNames().filter((name) => name !== "deck").join(", ");

/** A deck rejects every image until slides take pictures (D111, a later ticket). */
export const NOT_ON_SLIDES = { rejected: `a picture on a slide is not built yet; pictures build on the pages of these document types: ${PICTURE_PAGE_TYPES}. Remove it from the slide for now.` } as const;
/** A document title is a heading, which holds no picture. */
export const NOT_IN_TITLE = { rejected: `a picture stands alone on its own line in the document body, not in the title: write it as ${PICTURE_FORM}` } as const;

const PLACE_REASON = `a picture stands alone on its own line in the document body, not in running text, a heading, a list, a table, a quote, a note or a component: write it as ${PICTURE_FORM}`;
const REFERENCE_REASON = `write a picture with its path in place, as ${PICTURE_FORM}; the reference form ![description][name] is not read`;
const ADDRESS_REASON = "a picture is a PNG or JPEG file named by a path relative to the source file; a build loads nothing from the network or from other addresses";
const DESCRIPTION_REASON = `the description is empty: write a short description of the picture between the brackets (${PICTURE_FORM}); it is the alternative text in the PDF`;
const FORMAT_REASON = "the file is not a PNG or JPEG file: a picture is a PNG or JPEG file";

/** A URL scheme such as http: or data:. A file path has none. */
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** The format of the file bytes, or undefined when they are not a PNG or JPEG file. */
function mimeOf(bytes: Uint8Array): PictureMime | undefined {
  return FORMATS.find(({ signature }) => signature.every((byte, i) => bytes[i] === byte))?.mime;
}

/** A checked picture: its file as a data: URL, its description and its caption. */
type Picture = { src: string; description: string; caption: string | undefined };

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
  const caption = image.title?.trim();
  return { src: `data:${mime};base64,${bytes.toString("base64")}`, description, caption: caption === "" ? undefined : caption };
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
      node.data = { ...node.data, hName: "figure", hProperties: {}, hChildren: figureChildren(picture) };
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
