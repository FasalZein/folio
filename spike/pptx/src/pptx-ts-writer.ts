import PptxTs from "pptx-ts";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import type { DeckTheme, DeckWriter, LayoutSpec, PlaceholderSpec, ThemeFont } from "./writer";

// The theme font references in DrawingML: +mj-lt is the major (heading) font, +mn-lt the minor (body) font.
const THEME_FONT_REF: Record<ThemeFont, string> = { heading: "+mj-lt", body: "+mn-lt" };

function placeholderOptions(p: PlaceholderSpec) {
  const common = { name: p.name, idx: p.idx, ...p.box, margin: 0 };
  if (p.kind === "picture") {
    return { ...common, type: "pic" as const, shape: "roundRect" as const, rectRadius: p.radius };
  }
  return {
    ...common,
    type: p.kind,
    fontFace: THEME_FONT_REF[p.font],
    fontSize: p.sizePt,
    color: p.colour,
    valign: "top" as const,
    // The pptx-ts master text styles centre titles and bullet body text; a region is
    // left-aligned plain text in both renderers.
    align: "left" as const,
    bullet: false,
  };
}

// pptx-ts writes <a:prstGeom prst="rect"> on a picture that fills a picture placeholder,
// which hides the layout placeholder's rounded geometry. Patch: drop that geometry from the
// slide picture, so it inherits the layout's shape (and with it the style's radius).
const SLIDE_PART = /^ppt\/slides\/slide\d+\.xml$/;
const PLACEHOLDER_PIC_GEOMETRY = /(<p:pic>(?:(?!<\/p:pic>)[\s\S])*?<p:ph[^>]*\/>(?:(?!<\/p:pic>)[\s\S])*?)<a:prstGeom prst="rect"><a:avLst><\/a:avLst><\/a:prstGeom>/g;
function inheritPictureGeometry(bytes: Uint8Array): Uint8Array {
  const pkg = unzipSync(bytes);
  for (const part of Object.keys(pkg)) {
    if (SLIDE_PART.test(part)) pkg[part] = strToU8(strFromU8(pkg[part]!).replace(PLACEHOLDER_PIC_GEOMETRY, "$1"));
  }
  return zipSync(pkg);
}

// pptx-ts 5.0.0 adapter. pptx-ts writes one shared slide master (slideMaster1.xml);
// each defineSlideMaster() call adds one slide layout under it.
export function createPptxTsWriter(): DeckWriter {
  const pptx = new PptxTs();
  return {
    setSlideSize(w, h) {
      pptx.defineLayout({ name: "STAGE", width: w, height: h });
      pptx.layout = "STAGE";
    },
    setTheme(theme: DeckTheme) {
      pptx.theme = {
        headFontFace: theme.headingFont,
        bodyFontFace: theme.bodyFont,
        colorScheme: { ...theme.colours },
      };
    },
    defineLayout(layout: LayoutSpec) {
      pptx.defineSlideMaster({
        title: layout.name,
        background: { color: layout.background },
        objects: layout.placeholders.map((p) => ({ placeholder: { options: placeholderOptions(p) } })),
      });
    },
    addSlide(layout, text, images = {}) {
      const slide = pptx.addSlide({ masterTitle: layout });
      for (const [name, value] of Object.entries(text)) {
        slide.addText(value, { placeholder: name });
      }
      for (const [name, png] of Object.entries(images)) {
        slide.addImage({ placeholder: name, data: `image/png;base64,${Buffer.from(png).toString("base64")}` });
      }
    },
    // writeFile() throws runtime/file-output-unavailable on Bun by design; toBytes() is the Bun path.
    toBytes: async () => inheritPictureGeometry(await pptx.toBytes()),
  };
}
