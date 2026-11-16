# DESIGN: Gulf style, revised (light tone)

Direction: calm and exact. One deep teal card per page on grey paper, white cards in a bento grid, mint as the only tint, big tight titles with a grey second part.

## Approval

- The owner approved the prototype sample sheet on 13 Nov 2026. His words: "I approve the Gulf sample sheet".
- Prototype: `~/.pi/artifacts/design/folio-gulf-revised/final/index.html`. Page images: `~/.pi/artifacts/design/folio-gulf-revised/final/pages/`. Contact image: `~/.pi/artifacts/design/folio-gulf-revised/final/contact.png`.
- After the approval, two values were set to roles with no other change: the cover title uses the `display` role (the prototype showed 64 px; now 57 px), and the lead tile number on the tile grid slide uses 1.5 times `number` (the prototype showed 1.9 times). The sheet as approved is kept in `final/approved-as-seen/`.
- Decisions this note follows: D26, D27, D32, D48, D52, D65 to D71.
- Scope: the light tone of Gulf (D52). The dark and accent tones are not designed yet.

## Design tree

- Product / Gulf direction -> D70 and the brief: teal is the one strong accent on a neutral ground; no pictures on the sample sheet.
- Primitive / card colour -> white #ffffff (round 1, 13 Nov 2026)
- Primitive / teal tint -> mint #b4e4dc (round 1)
- Primitive / radius -> card 20 px, chip full pill (round 1)
- Primitive / type sizes -> bigger titles and numbers, weight 400 (round 1)
- Primitive / slide type -> slides set every type role at 1.5 times its A4 size (round 1)
- Component / label -> bracket (round 1)
- Component / title highlight -> grey part (round 1)
- Component / big number tile -> label top (round 1)
- Component / cover -> panel (round 1)
- Diagram / nodes -> cards on the paper (round 2)
- Diagram / line weight -> 2 px (round 2)
- Chart / bar chart -> one bar per category, one highlight (round 2)
- Chart / takeaway place -> the takeaway is the chart title (round 2)
- Chart / negative bars -> same tint, muted zero line, value past each bar end (#84 round, 16 Nov 2026)
- Chart / colour of the other marks -> the tint role (round 2)
- Chart / ranked bar list -> pill track (round 2)
- Diagram / timeline -> pill bars in one card (round 2)
- Diagram / nested arcs -> as shown, at most 4 arcs (round 2)
- Images -> the sample sheet has no pictures. On folio documents, a picture comes from the user or is made with the imagegen skill (owner, 13 Nov 2026).

## Roles that change

All other roles keep the values in `style.json`. No new role is added.

| Role | Old value | New value | Reason |
|---|---|---|---|
| card | #f0eee9 (sand) | #ffffff | D70: sand cards turn neutral. White cards give the highest text contrast and let grey chips and bar tracks show inside them. Grey cards on the grey paper looked muddy (round 1). |
| tile | #c6e6e4 | #b4e4dc | D70: pale teal is the tint of the panel. Mint reads clearly as teal next to the panel. The tile role also colours the marks that are not the highlight (bars, pills, arcs). |
| radius-card | 12px | 20px | D70: radius values grow. 20 px is round on A4 and still crisp on slides. |
| radius-chip | 4px | 999px | Chips, labels on lines, timeline bars and bar tracks are full pills. |
| line-weight | 1px | 2px | The owner found the spike lines too thin. |
| display | 3.5rem, weight 350, line-height 1.04, tracking -0.03em | 4.5rem, weight 400, line-height 1.0, tracking -0.03em | Big tight titles (D70). |
| title | 2.25rem, weight 350, line-height 1.1, tracking -0.025em | 2.75rem, weight 400, line-height 1.06, tracking -0.03em | Big tight titles (D70). |
| number | 2.25rem, weight 350, line-height 1 | 4rem, weight 400, line-height 1 | Big numbers in tiles (D70). |

Values that stay and carry the look: paper #f3f4f5, ink #172024, muted #59646a, panel #0d4f5b, panel-ink #ffffff, panel-muted #a7ccd1. Hanken Grotesk stays.

Rejected new role: a grey `mark` colour for chart marks. The owner chose the tint instead (round 2), so no style needs a new value.

### Radius values

- `radius-card`: 20px. Cards, tiles, diagram nodes and the chart card.
- `radius-chip`: 999px (full pill). Chips, line labels, timeline bars, ranked bar fills and tracks.
- Native PowerPoint: a rounded rectangle whose corner adjustment equals radius divided by the shorter side; a pill is the same shape at 50%.

## Type on slides

- On a slide, every type role is set at 1.5 times its A4 size. Example: body 9.5pt on A4, 14.25pt on a slide; display 57 px on A4, 85.5 px on a slide.
- Reason: a slide page is 13.333 in wide and A4 is 8.27 in wide. At A4 sizes, slide text was too small (round 1, Q8).
- Each style keeps one value per type role. The factor is the style's slide type scale, one value per style (D73): 1.5 for Gulf. The deck build applies it to every type role on a slide.

## Variants used on the sample sheet

| Component | Variant | Shape |
|---|---|---|
| card | filled | Flat fill, no border, no shadow, `radius-card`. Three fills: `card` (white), `tile` (tint), `panel` (dark). At most one panel card per page or slide. |
| label | bracket | "[ Triage ]": the brackets in `muted`, the word in `ink`, `label` role. On a panel: brackets in `panel-muted`, word in `panel-ink`. |
| chip | pill-filled | A full pill, `label` role. Used for line labels in diagrams. |
| big number tile | label-top | Label at the top (`label` role), the number (`number` role), then the caption (`body` role). The label sits at the top edge and the caption at the foot; in a tile of natural height the number sits right above the caption. Lead tiles set their number at 1.5 times `number`: the panel tile of a tile grid, and the top row of a stats page. |
| title highlight | grey-part | The second part of a title in `muted` (`panel-muted` on a panel). PowerPoint draws it as a second text run. |
| cover | panel | The panel card fills the page above a row of three tiles. The label sits at the top of the panel; the title (`display`) and a meta line (`body`, `panel-muted`) sit at its foot. The tiles: one tint, two white. |

## Diagram rules

These rules apply to every diagram that folio draws (D66), grid diagrams and flow diagrams.

- **Node shapes.**
  - Step and question nodes: a white card (`card`, `radius-card`), text in the `heading` role.
  - Outcome nodes: a tint card (`tile`).
  - The start node: the panel card (`panel`, text `panel-ink`). One per diagram.
  - Timeline items: full pills, one per row, the name inside in the `body` role. The current item is the panel colour; the others are the tint.
- **Lines.** Colour `ink`, width `line-weight` (2 px). Straight and orthogonal. The line starts 6 px from its source node. A filled triangle arrowhead, 4 px plus 2.2 times the line weight long. A down line leaves its node 36 px from the node's left edge, or at the centre of a node narrower than 72 px. Lines are not glued to boxes (D66).
- **Line labels.** A filled pill chip on the middle of the line: `ink` fill, `paper` text, `label` role ("Yes", "No").
- **Smallest text.** The `label` role: 0.8125rem, 7.7pt on A4, about 11.6pt on a slide. Node text is `heading`. The build fails on smaller diagram text (D66).
- **Filling the region.** The diagram takes all the height and width of its region. Rows share the height equally and the nodes are centred in their rows. Columns for a decision tree: question column 1.25 parts, line gap at least 96 px (0.5 parts), outcome column 1 part. The diagram sits on the paper, not inside a card.
- **Nested arcs.**
  - At most 4 arcs. They are concentric rings with a stroke of 18/168 of the box width, 24/168 apart.
  - Each arc starts at 12 o'clock and runs clockwise, with round ends. The track is `paper`.
  - The arc of the takeaway is `panel`; the others are `tile`.
  - Name and value sit in rows to the left of the rings, each row centred on the top of its ring. The takeaway sentence (`heading` role, weight 400) is under the rings.
  - PowerPoint: the "arc" preset shape with a thick line and a round line cap.
- **No** shadows, glows, blur, gradients or borders on nodes.

## Chart rules (D68, D69)

- **Bar chart (native PowerPoint chart).**
  - One series. One bar per category, ranked. Square bar ends (a native chart cannot round them).
  - One highlight bar in `panel`; the other bars in `tile`.
  - Values sit outside the end of each bar (`body` role, weight 650). The unit is in the value: "21 min".
  - Category names sit on the category axis (`body` role). The axis line is `muted` at `line-weight`.
  - No grid lines, no value axis, no legend box, no chart title inside the chart object.
  - A unit line sits above the plot (`body`, `muted`): "Minutes saved, 2025 to 2026".
- **Negative values in a bar chart (D101).** Owner choice in the #84 round on 16 Nov 2026: variant A, zero line muted grey 2 px, labels as shown. Prototype: `~/.pi/artifacts/design/folio-84-negative-bars/round1/index.html`; images in `round1/shots/` (`s-a.png` slide, `p-a.png` A4 page).
  - A negative bar runs from zero to the left. It takes the same colours as a positive bar: `tile`, or `panel` when it is the highlight. The sign shows by the bar's direction and the minus in its value; no colour means "below zero".
  - The zero line is the category axis line, `muted` at `line-weight`, where the value axis crosses 0. It runs the full plot height. With no negative value it is the left edge of the plot, as before.
  - Category names stay in one column at the left edge of the plot (PowerPoint: category axis labels at "low"), never beside the zero line, so no name sits on a negative bar.
  - Each value sits outside the end of its own bar, one label gap away: right of a positive bar, left of a negative bar (PowerPoint: "outside end"). A zero value has no bar; its label sits just right of the zero line.
  - The value prints as written, with its minus ("-1.0%", D82). The ranking stays largest first, so negative bars come last.
  - The value axis minimum and maximum come from the data at build time, with room for the outside labels at both ends. Edit Data keeps working: the bars, labels and zero line follow edited values; a value edited past the built range is cut off, as for the maximum today.
- **Takeaway.** The takeaway is the title of the chart block (`title` role, grey part allowed). Every chart has one (D69).
- **Highlight and total.** These are tiles beside the chart, not parts of the chart object. The highlight is a tint tile ("Saved at North Bay, 21 min"). The total is a white tile ("Network median, 19 min").
- **Series labels.** When a chart has more than one series, each series is named in place on its first mark, never in a legend box.
- **Ranked bar list (drawn by folio).**
  - The big total comes first: `number` role, then "in total" in `body`, `muted`.
  - Each row: the label (`body`), a pill track (`paper`, 16 px high on A4), a pill fill, and the value at the right (`body`, weight 650).
  - The top item is filled `panel`; the others `tile`. Rows spread evenly over the card.
- **Contrast of marks.** Tint marks on a white card are 1.39:1. This passes because every mark carries its value as text (WCAG 1.4.11 exception). A chart must never drop its value labels in Gulf.

## Measured contrast pairs (T3)

Rule used, because T3 names no threshold: WCAG 2.x. Text needs 4.5:1. Large text (24 px and over, or 18.66 px bold) needs 3:1. Lines and marks that carry meaning need 3:1. The text pairs were measured on the rendered prototype, on every element with text: 8 pairs, 0 failures (`final/contrast-probe.json`).

| Foreground | Background | Ratio | Use |
|---|---|---|---|
| ink #172024 | paper #f3f4f5 | 15.03 | titles, body |
| ink #172024 | card #ffffff | 16.55 | card text, node text |
| ink #172024 | tile #b4e4dc | 11.88 | tint card text, timeline pills |
| muted #59646a | paper #f3f4f5 | 5.52 | title grey part, labels, footer |
| muted #59646a | card #ffffff | 6.08 | unit lines, "in total", quarters |
| panel-ink #ffffff | panel #0d4f5b | 9.18 | panel text |
| panel-muted #a7ccd1 | panel #0d4f5b | 5.34 | panel labels and captions, grey part on the cover |
| paper #f3f4f5 | ink #172024 | 15.03 | "Yes" and "No" line labels |
| ink line #172024 | paper #f3f4f5 | 15.03 | diagram lines (non-text, 3:1) |
| panel #0d4f5b | card #ffffff | 9.18 | highlight bar, top ranked bar, takeaway arc |
| panel #0d4f5b | paper #f3f4f5 | 8.34 | start node |
| tile #b4e4dc | card #ffffff | 1.39 | other marks: passes only with value labels (see chart rules) |

Do not set `muted` text on `tile`: 4.36:1 fails for small text. Text on tint cards stays `ink`.

## Limits that bit

- Native chart bars have square ends, so the bar chart uses square bars. The ranked bar list is drawn by folio and keeps pills.
- A PowerPoint text highlight is square, so the title highlight is a grey part, not a marker.
- Slides share the type roles with A4, so the deck needs the 1.5 times slide rule above.

## Open for the build

- The dark and accent tones of Gulf (D52).
- The slide type scale is D73 in the specification. The contrast thresholds are in T3.
- Status and evidence colours do not appear on the sample sheet; their values are unchanged.
