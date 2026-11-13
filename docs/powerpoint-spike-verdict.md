# PowerPoint spike verdict (ticket #6)

Date: 13 Nov 2026. Spike code and findings: `spike/pptx/` and `spike/pptx/NOTE.md` (findings 1 to 36). Pass rules: D44.

## Verdict: the spike passes

| Rule (D44) | Result | Evidence |
|---|---|---|
| 1. Every text box has the same line count in the Chrome render and the PowerPoint render | Pass | Measured in Microsoft PowerPoint 16.115 on macOS: **0 of 27** text boxes differ (3 styles by 4 layouts). The prediction from font metrics and the LibreOffice render also give 0 of 27. Command: `bun run textfit -- --powerpoint` in `spike/pptx/`. |
| 2. A theme colour or font change in PowerPoint restyles every slide | Pass | The owner's hand check in PowerPoint on 13 Nov 2026, in his words: "all looks good". The spike check also proves that layout, slide, table, chart and diagram parts hold no literal colour and no literal font name (`bun run check`, 526 assertions). |
| 3. The converted diagram is editable | Pass | The same hand check. Slide 7 is one group of 17 native members (7 node shapes that hold their text, 4 label text boxes, 6 freeform lines) and no picture. |

The hand check covered the four PowerPoint steps of the checklist: theme colours, theme fonts, the diagram, and Edit Data on the chart. Keynote and Google Slides are out of scope by the owner's decision (D64).

## Library: pptx-ts 5.0.0

Use pptx-ts behind the writer interface (D43). Reasons:

- It runs on Bun 1.4.4. Its own file writer is blocked on Bun, so the adapter takes the bytes and writes them.
- It writes the theme (all twelve colour slots and both fonts), slide layouts with real placeholders, scheme colour references and theme font references with no change to the package after the write.
- It writes a native table, a native chart with an embedded workbook, groups, freeform lines and arrow heads itself.
- The package is changed after the write in three small, named places only: picture geometry, the `a:noAutofit` element, and the font data wrapped as EOT.

PptxGenJS 4.0.1 was not needed and was not tried, so this report holds no comparison with it. The risk stays as the specification states it: pptx-ts has one maintainer, and version 5.0.0 was one day old when it was installed past the 7-day age gate, with the owner's approval. The writer interface keeps a later swap small.

## Findings the PowerPoint renderer must carry

- **Text rules that made the counts agree (D42):** a line height of 1.2 times the font size in both renderers, written in points in the PowerPoint file; autofit off in every text body; zero insets.
- **Same count is not always the same break.** On one slide a word moved from line 2 to line 3 in PowerPoint with 3 lines in both. The check counts lines; it does not compare the words at each break.
- **Fonts.** PowerPoint for Mac accepts fonts embedded as uncompressed EOT. This is proved for two of the six test fonts. PowerPoint downloaded the other four by itself as Microsoft cloud fonts, so for them the embedding was not put to the test.
- **Chart text.** PowerPoint's chart engine does not use a font that is only embedded: chart text fell back to Calibri in two styles. Tables and the diagram use the embedded font.
- **Master.** pptx-ts puts placeholders on the layouts, not on the master, and the master still names Arial as its bullet font.
- **Diagram converter.** It reads the SVG that Pele 1.13.0 returns. Pele does not document that structure, so a Pele update can break the converter. Not mapped: arrow head size, round line caps, the corner radius of edge labels, exact text baselines.
- **Not run:** Open XML SDK validation of the files (T4).

## Not accepted: the look of the diagrams

The spike proves that a Pele diagram can become native, editable PowerPoint shapes. It does not prove that the diagram looks good. The owner's judgement on 13 Nov 2026: "the graphs are not looking good with just pele". How diagrams and charts get their look is open for the second stage (D36, D37, D39) and needs the owner's decision before the diagram tickets are written.
