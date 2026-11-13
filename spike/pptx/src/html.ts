// HTML renderer: the same content, style values and regions as the PowerPoint
// builder (D11). Each slide is one 1920 by 1080 <section>; regions are absolute boxes.
import { LAYOUTS, STAGE } from "./regions";
import type { DeckContent } from "./content";
import { lineHeightPx, type Style } from "./style";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fontUrl = async (path: string) => `data:font/ttf;base64,${Buffer.from(await Bun.file(path).arrayBuffer()).toString("base64")}`;

export async function buildHtml(style: Style, content: DeckContent, images: Record<string, Uint8Array>): Promise<string> {
  const css = [
    `@font-face { font-family: "${style.fonts.heading}"; src: url(${await fontUrl(style.fontFiles.heading)}) format("truetype"); }`,
    `@font-face { font-family: "${style.fonts.body}"; src: url(${await fontUrl(style.fontFiles.body)}) format("truetype"); }`,
    "html, body { margin: 0; padding: 0; }",
    `.slide { position: relative; width: ${STAGE.w}px; height: ${STAGE.h}px; overflow: hidden; background: #${style.colours.paper}; }`,
    // No padding, to match a PowerPoint placeholder with zero insets. Line height per role below, in
    // pixels, the same value the placeholder takes in points (D42).
    ".region { position: absolute; margin: 0; padding: 0; white-space: normal; overflow: visible; }",
    `.region.picture { border-radius: ${style.radius}px; overflow: hidden; }`,
    ".region.picture img { display: block; width: 100%; height: 100%; }",
    ...Object.entries(style.text).map(([role, t]) =>
      `.role-${role} { font-family: "${style.fonts[t.font]}"; font-size: ${t.size}px; line-height: ${lineHeightPx(t)}px; color: #${style.colours[t.colour]}; }`),
  ].join("\n");

  const slides = content.slides.map((slide, i) => {
    const regions = LAYOUTS[slide.layout].map((r) => {
      const box = `left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px`;
      if (r.kind === "picture") {
        const png = images[r.name]!;
        return `<div class="region picture" data-region="${r.name}" style="${box}"><img alt="" src="data:image/png;base64,${Buffer.from(png).toString("base64")}"></div>`;
      }
      return `<div class="region role-${r.role}" data-region="${r.name}" style="${box}">${esc(slide.text[r.name]!)}</div>`;
    });
    return `<section class="slide" id="slide-${i + 1}" data-layout="${slide.layout}">\n${regions.join("\n")}\n</section>`;
  });

  return `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>${esc(style.name)}</title>\n<style>\n${css}\n</style></head>\n<body>\n${slides.join("\n")}\n</body></html>\n`;
}
