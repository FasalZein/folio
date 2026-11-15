import PptxTs from "pptx-ts";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import type { DeckTheme, DeckWriter, EmbeddedFont, LayoutSpec, SlideParagraph, TextPlaceholder, ThemeFont } from "./deck-writer";
import { toEot } from "./eot";
import { FolioError } from "./errors";

// The pptx-ts 5.0.0 adapter of the writer interface (D43): the only module that
// imports pptx-ts. Ideas from the PowerPoint spike (spike/pptx/NOTE.md); the
// pipeline does not import spike code.

// The theme font references in DrawingML: +mj-lt is the major (heading) font, +mn-lt the minor (body) font.
const THEME_FONT_REF: Record<ThemeFont, string> = { heading: "+mj-lt", body: "+mn-lt" };

/**
 * D42, #61: PowerPoint pair-kerns a run only at or above its kern size; the
 * pptx-ts master says 12 pt, and pptx-ts writes kern="0" (no kerning) on a run
 * with letter spacing. Chrome kerns text of every size, tracked or not, and
 * the text fit prediction (src/text-fit.ts) kerns every run. So every run says
 * it is kerned from 1 pt up, which no slide text is below.
 */
const KERN_FROM_PT = 1;

/** pptx-ts names the stage size it is given; this is that name. */
const SLIDE_SIZE_NAME = "STAGE";

function placeholderOptions(p: TextPlaceholder) {
  return {
    name: p.name,
    idx: p.idx,
    type: p.kind,
    ...p.box,
    // D42: zero insets.
    margin: 0,
    fontFace: THEME_FONT_REF[p.font],
    fontSize: p.sizePt,
    lineSpacing: p.lineSpacingPt,
    charSpacing: p.charSpacingPt,
    kerning: KERN_FROM_PT,
    // pptx-ts writes no autofit element for "none"; noAutofit below makes it explicit.
    fit: "none" as const,
    color: p.colour,
    valign: "top" as const,
    // The pptx-ts master text styles centre titles and put bullets on body
    // text; a region is left-aligned plain text in both renderers.
    align: "left" as const,
    bullet: false,
  };
}

/**
 * The value of a fixed colour role, without the "#". The role type keeps a
 * literal out at compile time; this check keeps one out that a cast lets in.
 */
function fixedColour(theme: DeckTheme | undefined, role: string): string {
  if (theme === undefined) throw new FolioError("the deck writer has no theme yet: call setTheme before addSlide");
  if (!Object.hasOwn(theme.fixedColours, role)) throw new FolioError(`not a status or evidence role: ${role}`);
  return theme.fixedColours[role as keyof DeckTheme["fixedColours"]].replace(/^#/, "");
}

/**
 * The runs of the paragraphs: the last run of each paragraph but the last
 * ends its paragraph. A coloured paragraph's run carries its fixed colour; a
 * run with formatting carries its bold, italic and link target.
 */
const paragraphRuns = (paragraphs: readonly SlideParagraph[], theme: DeckTheme | undefined, charSpacing: number) =>
  paragraphs.flatMap((p, i) => {
    const breakLine = i < paragraphs.length - 1;
    if (typeof p === "string") return [{ text: p, options: { breakLine, charSpacing, kerning: KERN_FROM_PT } }];
    if ("colour" in p) return [{ text: p.text, options: { breakLine, charSpacing, kerning: KERN_FROM_PT, color: fixedColour(theme, p.colour) } }];
    return p.runs.map((run, j) => ({
      text: run.text,
      options: { breakLine: breakLine && j === p.runs.length - 1, softBreakBefore: run.lineBreakBefore, charSpacing, kerning: KERN_FROM_PT, bold: run.bold, italic: run.italic, ...(run.link === undefined ? {} : { hyperlink: { url: run.link } }) },
    }));
  });

// Changes to the package after the write. pptx-ts has no option for any of them.
// D42: pptx-ts stores an embedded font as the bare font file; PowerPoint for
// Mac and LibreOffice read it as EOT (src/eot.ts).
const FONT_PART = /^ppt\/fonts\/[^/]+\.fntdata$/;
const SLIDE_OR_LAYOUT_PART = /^ppt\/(slides\/slide|slideLayouts\/slideLayout)\d+\.xml$/;
// D42: autofit off. pptx-ts leaves <a:bodyPr> empty for fit "none", so
// PowerPoint would take the autofit setting from the master.
const EMPTY_BODY_PR = /(<a:bodyPr\b[^>]*>)(<\/a:bodyPr>)/g;

/**
 * pptx-ts always writes a blank layout named DEFAULT (its own docs say it
 * cannot be removed). No slide uses it; it is removed so the master holds one
 * layout per slide layout in use (D41): the part, its relationships, its
 * content type and its entry in the master.
 */
function removeDefaultLayout(pkg: Record<string, Uint8Array>): void {
  const text = (part: string) => strFromU8(pkg[part]!);
  const layout = Object.keys(pkg).find((part) => /^ppt\/slideLayouts\/slideLayout\d+\.xml$/.test(part) && text(part).includes('<p:cSld name="DEFAULT"'));
  if (layout === undefined) return;
  const file = layout.slice(layout.lastIndexOf("/") + 1);
  delete pkg[layout];
  delete pkg[`ppt/slideLayouts/_rels/${file}.rels`];
  pkg["[Content_Types].xml"] = strToU8(text("[Content_Types].xml").replace(new RegExp(`<Override PartName="/ppt/slideLayouts/${file}"[^>]*/>`), ""));
  for (const part of Object.keys(pkg).filter((name) => /^ppt\/slideMasters\/slideMaster\d+\.xml$/.test(name))) {
    const relsPart = part.replace("slideMasters/", "slideMasters/_rels/") + ".rels";
    const rels = text(relsPart);
    const id = rels.match(new RegExp(`<Relationship Id="([^"]+)"[^>]*Target="\\.\\./slideLayouts/${file}"[^>]*/>`))?.[1];
    if (id === undefined) continue;
    pkg[relsPart] = strToU8(rels.replace(new RegExp(`<Relationship Id="${id}"[^>]*/>`), ""));
    pkg[part] = strToU8(text(part).replace(new RegExp(`<p:sldLayoutId [^>]*r:id="${id}"/>`), ""));
  }
}

function patchPackage(bytes: Uint8Array): Uint8Array {
  const pkg = unzipSync(bytes);
  removeDefaultLayout(pkg);
  for (const part of Object.keys(pkg)) {
    if (SLIDE_OR_LAYOUT_PART.test(part)) pkg[part] = strToU8(strFromU8(pkg[part]!).replace(EMPTY_BODY_PR, "$1<a:noAutofit/>$2"));
    if (FONT_PART.test(part)) pkg[part] = toEot(pkg[part]!);
  }
  return zipSync(pkg);
}

/**
 * A DeckWriter on pptx-ts 5.0.0. pptx-ts writes one shared slide master;
 * each defineSlideMaster() call adds one slide layout under it.
 */
export function createPptxTsWriter(): DeckWriter {
  const pptx = new PptxTs();
  let deckTheme: DeckTheme | undefined;
  // pptx-ts embeds a font asynchronously; toBytes waits for every one.
  const fonts: Promise<void>[] = [];
  // The letter spacing of each placeholder, by layout and placeholder name: every run of a slide carries it.
  const charSpacing = new Map<string, number>();
  return {
    setSlideSize(width, height) {
      pptx.defineLayout({ name: SLIDE_SIZE_NAME, width, height });
      pptx.layout = SLIDE_SIZE_NAME;
    },
    setTheme(theme: DeckTheme) {
      deckTheme = theme;
      const colorScheme = Object.fromEntries(Object.entries(theme.colours).map(([slot, colour]) => [slot, colour.replace(/^#/, "")]));
      pptx.theme = { headFontFace: theme.headingFont, bodyFontFace: theme.bodyFont, colorScheme };
    },
    defineLayout(layout: LayoutSpec) {
      for (const p of layout.placeholders) charSpacing.set(`${layout.name}/${p.name}`, p.charSpacingPt);
      pptx.defineSlideMaster({
        title: layout.name,
        background: { color: layout.background },
        objects: layout.placeholders.map((p) => ({ placeholder: { options: placeholderOptions(p) } })),
      });
    },
    addSlide(layout, text) {
      // Resolve every colour first, so a rejected colour adds no slide.
      const runs = Object.entries(text).map(([name, paragraphs]) => [name, paragraphRuns(paragraphs, deckTheme, charSpacing.get(`${layout}/${name}`) ?? 0)] as const);
      const slide = pptx.addSlide({ masterTitle: layout });
      for (const [name, paragraphRuns] of runs) slide.addText(paragraphRuns, { placeholder: name });
    },
    embedFont(font: EmbeddedFont) {
      fonts.push(pptx.embedFont({ data: font.data, typeface: font.family, style: font.slot }));
    },
    // pptx-ts writeFile() throws on Bun by design; toBytes() is the Bun path.
    async toBytes() {
      await Promise.all(fonts);
      return patchPackage(await pptx.toBytes());
    },
  };
}
