# Brand kit

A **brand kit** is one company's colours, fonts, logos and voice. It sits on top of a style and changes only those values. Make one kit per brand that you write for; the owner approves it on a sample.

## Steps

### 1. Collect candidates

The owner gives one or more sources: the brand's website address, its documents or decks, or its brand guide or token file. From each source, list each candidate with the source that gave it:

- **Colours**, as hex values, each with its use: page ground, text, secondary text, rules, card ground, the one strong accent, a light tint of the accent (tiles, bars, diagram nodes), a paler tint (chips), the dark band or cover ground, the text on it and a muted text on it.
- **Fonts**: the family and the weights in use. A website's CSS names the families; a PDF names its fonts in its file properties.
- **Logos**: a version for light grounds (dark mark) and a version for dark grounds (light mark).
- **Voice**: copy rules and banned items (a word, a mark such as the em dash).

When two sources give different values for one use, ask the owner once, in one question that lists each conflict with its options and sources.

Done when each use above has one value, each value names its source, and each conflict carries the owner's answer.

### 2. Get the font files

The kit ships a TrueType (`.ttf`) or OpenType (`.otf`) file for each family it sets. A website serves WOFF or WOFF2 files, which folio rejects: take the files from the font's own release (an OFL font from the Google Fonts repository ships TTF files and its `OFL.txt`). The build fails on a font whose embedding flag forbids embedding (D31). When the brand font is licensed and its file cannot ship, ask the owner: an OFL font close to it, or the style's own font (leave the type roles out).

Done when each family the kit sets has a TTF or OTF file and its licence file.

### 3. Make the kit folder

Put the kit in the brand's own folder (for example `<brand folder>/folio-kit/`), never inside the folio repository (D29). Every file that `kit.json` names is inside the kit folder, by a path relative to it:

```text
folio-kit/
  kit.json
  voice.md          (optional)
  logo-light.svg
  logo-dark.svg
  fonts/BrandSans[wght].ttf
  fonts/OFL.txt
```

`kit.json` takes these keys; `"name"` and `"logos"` are required:

```json
{
  "name": "Tidewell",
  "style": "gulf",
  "colours": {
    "paper": "#f6f5f1", "ink": "#1b2430", "muted": "#5a6470", "line": "#d9d6cf", "card": "#ffffff",
    "tile": "#f0d2bd", "accent": "#7a3b12", "accent-tint": "#efe3da",
    "panel": "#22303f", "panel-ink": "#ffffff", "panel-muted": "#c9b8a8"
  },
  "type": {
    "display": { "family": "Brand Sans", "weight": 400 },
    "body": { "family": "Brand Sans", "weight": 400 }
  },
  "fonts": [{ "family": "Brand Sans", "file": "fonts/BrandSans[wght].ttf", "weight": "100 900", "style": "normal" }],
  "logos": { "light": "logo-light.svg", "dark": "logo-dark.svg" }
}
```

- `"style"`: the default style: a shipped style name, or a path that starts with `./` to a style folder inside the kit (`"./style"`). A bare folder name reads as a shipped style name and fails.
- `"colours"`: colour role names of the style (its `style.json` lists them) to hex values. Set every role that carries the brand, from the uses of step 1: page ground `"paper"`, text `"ink"`, secondary text `"muted"`, rules `"line"`, card ground `"card"`, accent tint `"tile"`, cover ground `"panel"`, text on it `"panel-ink"`, muted text on it `"panel-muted"`, accent `"accent"`, paler tint `"accent-tint"`. A role left out keeps the style's colour and shows the style's palette. The status and evidence roles carry meaning, not brand: they may keep the style's values.
- `"type"`: type role names to a family, a weight or both. Size, line height and tracking stay with the style. A deck takes only two families, the title role's and the body role's: every type role, label and number included, uses one of those two.
- `"fonts"`: one entry per file, as in a style's `style.json`.
- `"logos"`: a `"light"` and a `"dark"` file, each PNG or SVG. An SVG logo needs a width and a height in px, or a viewBox. The light logo goes on the panel colour (the page cover); the dark logo goes on light grounds (the page header, the slide cover).

The optional `voice.md` starts with front matter that holds `banned:`, a YAML list of strings; its body holds the copy rules that you follow when you write for the brand. The build fails at each source line that holds a banned item.

Done when the kit folder holds `kit.json`, every file it names and, when step 1 found voice rules, `voice.md`.

### 4. Register the kit

Run `folio kit add <name> <kit folder>`. It checks the kit first; a fault names the `kit.json` key and the reason.

Done when `folio kit list` shows the name with the kit folder.

### 5. Build the kit sample

Run `folio sample --kit <name>`; put a style name before `--kit` to try the kit on another style. The sample text is fixed, so fix each failure in the kit:

- **contrast**: the line names the two roles, their colours, which one comes from the kit, and the ratio under its threshold. Change the kit colour until the pair passes (4.5:1 for small text), or set the paired role in the kit too.
- **overflow** or **diagram fit**: a text runs past its box, most often because the kit font is wider than the style's font. Keep the wide family on the display and title roles only and give the other roles a narrower family, or leave the type roles out.

Then read both `contact-pages.png` and `contact-slides.png` in the sample folder. A colour of the style's own palette (for Gulf: mint tiles and bars, teal text on the cover) means a brand role is still unset: set it in `kit.json` and build the sample again.

Done when `folio sample --kit <name>` exits 0 and neither contact image shows a colour of the style's palette.

### 6. Owner approval

Show the owner `contact-pages.png` and `contact-slides.png` from the sample folder, and ask for approval of the kit. On a change, go back to step 3.

Done when the owner approves the kit in words; record his words in your report.

### 7. Use the kit

A source names the kit with the front matter key `kit`:

```yaml
---
type: report
kit: tidewell
title: Quarterly review
---
```

The style comes from `--style` first, then the front matter `style`, then the kit's default style.

Done when the source builds with `folio build` and its page images show the kit's colours and logo.
