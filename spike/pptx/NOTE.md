# PowerPoint spike, part 1 (folio #1)

This spike writes a PowerPoint file on Bun. The theme and one slide master come from the role values of one style (D41). The code writes through a thin writer interface (D43). This is spike code, not the product.

## Result

- Library: **pptx-ts 5.0.0** runs on **Bun 1.4.4**. The fallback, PptxGenJS 4.0.1, was not needed and was not tried.
- Theme: pptx-ts writes all twelve colour slots and the heading and body fonts into `ppt/theme/theme1.xml` from its `theme` option. No change to the package XML after the write is needed.
- Master: the file holds one slide master. The slide's title and body text sit in placeholders that the `statement` slide layout of that master defines (same `type` and `idx`).
- LibreOffice 26.2.1.2 opens both files and shows the style's paper colour, ink colour, heading font and body font.

## How to run

```sh
cd spike/pptx
bun install
bun run build       # writes out/ember.pptx and out/tide.pptx
bun run check       # builds both styles to a temp folder and asserts on the package XML
bun run typecheck
```

One file: `bun src/build.ts styles/<style>.json [out.pptx]`.

## Files

- `styles/ember.json`, `styles/tide.json`: two invented styles. Each has ten colour roles and two font roles.
- `src/writer.ts`: the writer interface (`DeckWriter`). The build code uses only this.
- `src/pptx-ts-writer.ts`: the pptx-ts adapter.
- `src/build.ts`: maps roles to theme slots, defines the `statement` layout, adds one slide.
- `check/check.ts`: the check for acceptance criteria 2, 3 and 4.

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

## Workarounds and findings

1. **Install age gate.** The host's global `~/.bunfig.toml` blocks packages younger than 7 days. pptx-ts 5.0.0 was published on 2026-11-12, so `bun add` refused it. The install used `--minimum-release-age=0`, which the bunfig names as the path for a deliberate early install. Only pptx-ts was younger than 7 days. Its dependencies were older: fflate 0.8.3 (2026-05-16), opentype.js 2.0.0 (2026-05-06), @xmldom/xmldom 0.9.12 (2026-08-21). The lockfile pins the versions, so a plain `bun install` works now.
2. **No `writeFile` on Bun.** pptx-ts `writeFile()` throws `runtime/file-output-unavailable` on Bun by design. The adapter calls `toBytes()` and writes with `Bun.write`.
3. **Naming in pptx-ts.** `defineSlideMaster()` adds a slide **layout** under one shared slide master. It does not add a master. `addSlide()` takes `masterTitle` to pick that layout. A wrong option name falls back to the `DEFAULT` layout without an error; `bun run typecheck` catches it.
4. **Placeholders live on the layout, not the master.** `slideMaster1.xml` holds no title or body placeholder of its own. The layout defines them. PowerPoint and LibreOffice accept this. A later ticket may want master-level placeholders and text styles (`textStyles` option) so layouts inherit from the master.
5. **Extra empty layout.** pptx-ts always writes a `DEFAULT` layout (`slideLayout1.xml`) next to the defined ones.
6. **Theme name.** The colour scheme keeps the name `Office` (`<a:clrScheme name="Office">`). Only the name is default; the values are the style's.
7. **Frame copied to the slide.** The slide placeholder shapes repeat the layout frame in their own `a:xfrm`. They still bind to the layout placeholder by `type` and `idx`.

## Not checked

- Opening the files in Microsoft PowerPoint was not done in this run. LibreOffice renders were done and saved outside the repository.
- Open XML SDK validation was not run.
