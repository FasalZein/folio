# PowerPoint spike (folio #1, #2, #3)

This spike writes a deck as a PowerPoint file and as HTML on Bun, from one style, one content file and one slide grid. The theme and one slide master come from the role values of the style (D41). The PowerPoint code writes through a thin writer interface (D43). This is spike code, not the product.

## Result

- Library: **pptx-ts 5.0.0** runs on **Bun 1.4.4**. The fallback, PptxGenJS 4.0.1, was not needed and was not tried.
- Theme: pptx-ts writes all twelve colour slots and the heading and body fonts into `ppt/theme/theme1.xml` from its `theme` option. No change to the package XML after the write is needed.
- Master: the file holds one slide master with four slide layouts (`cover`, `twoColumns`, `fact`, `imageRight`; #2 replaced the `statement` layout of #1). All slide text and the picture sit in placeholders that the slide's layout defines (same `type` and `idx`).
- LibreOffice 26.2.1.2 opens both files and shows the style's paper colour, ink colour, heading font and body font.

## How to run

```sh
cd spike/pptx
bun install
bun run build       # writes out/<style>.pptx and out/<style>.html for every styles/*.json
bun run render      # Chrome renders each HTML slide to out/png/<style>-<n>.png (1920 by 1080)
bun run check       # builds and renders into a temp folder, asserts on the package XML, the HTML and the PNG sizes
bun run textfit     # text fit report (#3): out/textfit/report.md and out/textfit/side-by-side/<style>-<n>.png
bun run typecheck
```

One style: `bun src/build.ts --out <dir> <style>`. It reads `styles/<style>.json` and `content/<style>.json`.
LibreOffice render (as used for the proof images): `soffice -env:UserInstallation=file://<tmp>/profile --headless --convert-to pdf --outdir <tmp> out/*.pptx`, then `pdftoppm -png -scale-to-x 1920 -scale-to-y 1080 <tmp>/<style>.pdf <png prefix>`.

## Files

- `src/regions.ts`: the slide grid (D13). A 1920 by 1080 stage and the named regions of the four slide layouts: `cover`, `twoColumns`, `fact`, `imageRight`. A region names a text role (title, subtitle, body, number, caption) or a picture. It names no colour, font or size. Both renderers read this file.
- `styles/ember.json`, `styles/tide.json`, `styles/grove.json`: three invented styles. Each has ten colour roles, two font roles with their font files, one corner radius, and a font role, size (stage pixels) and colour role per text role. They differ in paper colour (light warm, light cool, dark), fonts and radius (24, 0 and 120 px).
- `content/<style>.json`: the four slides per style. Each has one long title (cover, two columns) and one long paragraph (two columns, left).
- `fonts/<family>/`: the six font files (SIL OFL, from github.com/google/fonts `ofl/`, one regular weight each) with their `OFL.txt`. ember: DM Serif Display + Lato. tide: Bebas Neue + Crimson Text. grove: Abril Fatface + Space Mono.
- `src/writer.ts`: the writer interface (`DeckWriter`). It takes colours only as scheme colours (`tx1`, `bg1`, `accent1` ...) and fonts only as `heading` or `body`, so a literal value cannot be passed.
- `src/pptx-ts-writer.ts`: the pptx-ts adapter, the only file that imports pptx-ts.
- `src/build.ts`: the one build command. Maps roles to theme slots and scheme colours, converts regions to placeholders (144 stage pixels per inch, so 1 stage pixel is 0.5 pt on a 13.333 by 7.5 in slide), writes the .pptx and the HTML.
- `src/content.ts`: loads a content file and checks that every text region of each slide's layout has text.
- `src/html.ts`: the HTML renderer. One `<section class="slide">` of 1920 by 1080 px per slide, one absolute box per region, fonts loaded from the font files with `@font-face`.
- `src/render.ts`: Chrome render through Playwright 1.65.0 (the pipeline's version), one PNG per slide section.
- `src/image.ts`: generates the plain banded PNG for the picture region from the style's panel and accent values. Both renderers use the same bytes.
- `check/check.ts`: the check for #1 (theme), #2 (criteria 1 to 4 and the theme reference rule) and the #3 file rules (line spacing, autofit, embedded fonts).
- `src/textfit.ts`: the text fit report (#3). Builds every style into a temp folder, counts lines per text box in Chrome, predicts PowerPoint's count from the font files, renders the .pptx with LibreOffice when installed, and writes `report.md` plus one side by side image per slide. The report states its method and limits. `--out <dir>` changes the output folder. It imports `pptx-ts/measure` for font metrics only; all writing still goes through the writer interface (D43).
- `src/eot.ts`: wraps a TrueType file in an uncompressed EOT header (finding 15).

## What the check asserts (expected values from the style, content and region files)

1. One command (`bun src/build.ts --out <dir>`) writes `<style>.pptx` and `<style>.html` for every style.
2. Every layout of `regions.ts` is a slide layout under the one slide master, with one placeholder per region: type (`title`, `body`, `pic`), idx (title 0, others 1, 2 ... in region order) and frame (region times `sldSz.cx / 1920` EMU). Every slide uses the layout its content names; each region's text sits in the matching placeholder; no slide holds a shape without a placeholder.
3. The theme reference rule: no slide layout or slide part holds `a:srgbClr`, `a:sysClr`, `a:scrgbClr`, `a:hslClr` or `a:prstClr`, and every `a:latin`, `a:ea`, `a:cs`, `a:sym` typeface is a theme reference (`+mj-*`, `+mn-*`). Each layout background is `bg1` (paper). Each text placeholder has the scheme colour of its role, `+mj-lt` or `+mn-lt` for its font role, and the size of its role. The picture placeholder is `roundRect` with the style radius.
4. The three files differ only by style data: placeholder types, idx and frames are identical across styles, each theme differs, the styles differ in colour, fonts and radius, and no `src/*.ts` file holds a hex colour literal, a style font name or a numeric size literal. Each style's font file holds the family name the style names, and its `OFL.txt` sits next to it.
5. Chrome renders 4 PNGs per style, each 1920 by 1080 (read from the PNG header).
6. (#3) Every text placeholder, in the layout and on the slide, has `a:lnSpc/a:spcPts` = 1.2 times the role size in points and `a:noAutofit`. The HTML gives each role `line-height` = 1.2 times its size in pixels. `presentation.xml` lists both style fonts as embedded fonts, and both `ppt/fonts/*.fntdata` parts are EOT.

## Role to theme slot map

| Slot | Role | Slot | Role |
|---|---|---|---|
| dk1 | ink | accent3 | line |
| lt1 | paper | accent4 | positive |
| dk2 | panelText | accent5 | negative |
| lt2 | panel | accent6 | warning |
| accent1 | accent | hlink | accent |
| accent2 | muted | folHlink | muted |

Every slot takes a style value, so no Office default colour stays in the theme. The heading font goes to `a:majorFont`, the body font to `a:minorFont`.

Slides and layouts point at the theme through the master's default colour map: ink `tx1`, paper `bg1`, panelText `tx2`, panel `bg2`, accent `accent1`, muted `accent2`, line `accent3`, positive `accent4`, negative `accent5`, warning `accent6`. A role that shares a slot with another role (hlink, folHlink) is never used in slide text.

## Workarounds and findings

1. **Install age gate.** The host's global `~/.bunfig.toml` blocks packages younger than 7 days. pptx-ts 5.0.0 was published on 2026-11-12, so `bun add` refused it. The install used `--minimum-release-age=0`, which the bunfig names as the path for a deliberate early install. Only pptx-ts was younger than 7 days. Its dependencies were older: fflate 0.8.3 (2026-05-16), opentype.js 2.0.0 (2026-05-06), @xmldom/xmldom 0.9.12 (2026-08-21). The lockfile pins the versions, so a plain `bun install` works now.
2. **No `writeFile` on Bun.** pptx-ts `writeFile()` throws `runtime/file-output-unavailable` on Bun by design. The adapter calls `toBytes()` and writes with `Bun.write`.
3. **Naming in pptx-ts.** `defineSlideMaster()` adds a slide **layout** under one shared slide master. It does not add a master. `addSlide()` takes `masterTitle` to pick that layout. A wrong option name falls back to the `DEFAULT` layout without an error; `bun run typecheck` catches it.
4. **Placeholders live on the layout, not the master.** `slideMaster1.xml` holds no title or body placeholder of its own. The layout defines them. PowerPoint and LibreOffice accept this. A later ticket may want master-level placeholders and text styles (`textStyles` option) so layouts inherit from the master.
5. **Extra empty layout.** pptx-ts always writes a `DEFAULT` layout (`slideLayout1.xml`) next to the defined ones.
6. **Theme name.** The colour scheme keeps the name `Office` (`<a:clrScheme name="Office">`). Only the name is default; the values are the style's.
7. **Frame copied to the slide.** The slide placeholder shapes repeat the layout frame in their own `a:xfrm`. They still bind to the layout placeholder by `type` and `idx`.

8. **Theme references work without patches for text and backgrounds.** pptx-ts writes `color: "tx1"` as `<a:schemeClr val="tx1"/>`, `background: { color: "bg1" }` as a scheme colour background, and `fontFace: "+mj-lt"` / `"+mn-lt"` as the theme heading and body font references. The slide copies the run properties of the layout (`a:rPr` with the same scheme colour and font reference), which still restyle with the theme.
9. **Patch: picture geometry.** When `addImage({ placeholder })` fills a picture placeholder, pptx-ts writes `<a:prstGeom prst="rect">` on the slide picture. That hides the rounded geometry (style radius) of the layout placeholder. The adapter removes that element from slide pictures after the write (`inheritPictureGeometry` in `src/pptx-ts-writer.ts`), so the picture inherits the layout's `roundRect`. This is the only XML patch.
10. **Master text styles centre titles and add bullets.** The pptx-ts master `p:txStyles` centres titles and puts bullets on body text. PowerPoint and LibreOffice apply them to the placeholders. Each text placeholder now sets `align: "left"` and `bullet: false`, so both renderers draw left-aligned plain text. The master's bullet font (`a:buFont typeface="Arial"`) stays in `slideMaster1.xml`; the check covers only layout and slide parts.
11. **Slide size.** pptx-ts `defineLayout({ name, width, height })` sets the slide size. The spike uses 13.333 by 7.5 in (`sldSz` 12192000 by 6858000 EMU), so one stage pixel is 6350 EMU and 0.5 pt.
12. **LibreOffice on macOS does not see the spike fonts.** LibreOffice 26.2 loads only installed fonts and fonts from its own app bundle (`Contents/Resources/fonts/truetype`). A profile folder `user/fonts` has no effect on macOS. A copied app bundle with extra fonts is killed by code signing. So the LibreOffice renders substitute the fonts (pdffonts: Liberation Serif, Liberation Mono, Arial Unicode MS), and lines wrap differently from Chrome. For #3, either install the six font files for the user (`~/Library/Fonts`) on the render host, or embed the fonts in the .pptx.
13. **Line height.** (#2) The HTML used `line-height: normal` and the placeholders single spacing. #3 replaced both with an exact line height of 1.2 times the font size (`LINE_HEIGHT_RATIO` in `src/style.ts`): pixels in the HTML, points in the .pptx (D42).
14. **Line spacing in points and autofit off (#3).** pptx-ts `lineSpacing` (points) writes `<a:lnSpc><a:spcPts/></a:lnSpc>` in the layout `lstStyle` and in each slide paragraph. `fit: "none"` writes no autofit element, so PowerPoint would take the setting from the master. Patch: the adapter writes `<a:noAutofit/>` into every empty `a:bodyPr` of the layouts and slides.
15. **Embedded fonts need EOT for LibreOffice (#3).** pptx-ts `embedFont` stores the raw TrueType file as `ppt/fonts/fontN.fntdata` and lists it in `p:embeddedFontLst`. LibreOffice 26.2.1.2 ignores that: pdffonts showed Liberation Serif, Liberation Mono and Arial Unicode MS. Its bundle links libeot, so it reads embedded .pptx fonts as EOT. Patch: the adapter wraps each font part in an uncompressed EOT header, version 0x00020001 (`src/eot.ts`). After that pdffonts shows the six style fonts (DMSerifDisplay-Regular, Lato-Regular, BebasNeue-Regular, CrimsonText-Regular, AbrilFatface-Regular, SpaceMono-Regular), and finding 12 no longer applies to these files: no font install is needed for LibreOffice renders. Not verified: whether Microsoft PowerPoint accepts this uncompressed EOT data (the hand check, #6).
16. **Text fit result (#3).** 27 text boxes (3 styles by 4 layouts). Chrome and the PowerPoint prediction from font metrics agree on all 27: 0 differ. LibreOffice, with the embedded fonts, also agrees with Chrome on all 27. One box is near a line break: the tide cover title wraps to 2 lines with raw advances and to 3 lines with the 3% wider advances that pptx-ts calibrated against PowerPoint. That box is the first one to look at in PowerPoint (#6).
17. **Vertical text position.** In the side by side images LibreOffice draws the text a few pixels lower than Chrome under the same exact line height (visible on the tide cover title). Line counts are the same. Where each renderer puts the first baseline inside an exact line height is not yet measured.
18. **Reading LibreOffice lines from its PDF.** `pdftotext -bbox-layout` gives one box per text line. A glyph box can start above the region top (tall ascenders, tight line spacing), so the report places each line by its vertical centre. A first version that used the box top counted one line too few in every body and caption box.

## Not checked

- Opening the files in Microsoft PowerPoint was not done (#1, #2, #3). The PowerPoint line count in the #3 report is a prediction from font metrics, not a PowerPoint render. LibreOffice renders were done and saved outside the repository.
- A theme change in PowerPoint (D44 b) was not done by hand; the owner tests it in #6. The check proves only that layout and slide parts reference the theme.
- Open XML SDK validation was not run.
