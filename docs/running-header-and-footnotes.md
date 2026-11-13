# Running header and footnotes (ticket #21)

This note records how folio prints the running header with the current section title, a gap in Chrome (D9), what it costs in build time, why footnotes at the page bottom are not built, and the endnote form that replaces them (D63).

## What Chrome 158 does not do

Checked on the Chrome build of Playwright 1.65.0 (Chrome 158.0.8127.18), each with a small page printed to PDF and read back with pdf.js:

| CSS feature | Result |
| --- | --- |
| `string-set` and `string()` in a margin box | not supported: the margin box is empty |
| `@page :nth(n)` | not supported: the rule has no effect |
| `position: running()` and `element()` | not supported: the element stays in the body |
| `float: footnote` | not supported: the note text stays inline |
| named pages (`page: name`) with their own margin boxes | supported, but each change of name forces a page break |
| `@counter-style` used in a margin box, `counter(page, <style>)` | supported |
| a link to an id inside a `hidden` element | Chrome still writes a named destination for the id |

## Running header

### What a page shows

A section is a `##` heading of the document body, as in the contents list (`docs/contents-page-numbers.md`). The header sits in the top left page margin box, with the `label` type role and the `muted` colour role (variant `plain`). The `report` type carries it.

- A page where one or more sections start shows the title of the first section that starts on it. This is the CSS default `string(name, first)`. So when a section starts in the middle of a page, that page shows the new section.
- A page where no section starts shows the title of the last section that started before it.
- A page before the first section shows nothing.

### Method

1. Before rendering, the build gives each `##` heading an id and a `data-section` mark that holds its title (`src/contents.ts`).
2. The header margin box prints `counter(page, folio-section)`: the page number, written in the counter style `folio-section`.
3. Before the first print, the print step adds a hidden link to each section id, so that Chrome writes a named destination for each heading, and a `folio-section` counter style that prints nothing (`src/running-header.ts`).
4. The print step prints, reads the page of each heading from its named destination with pdf.js, and works out the title of each page with the rule above.
5. It reads the text in the top page margin of each page of the same PDF. If a page does not show its title, it writes a new `folio-section` counter style (`system: fixed`, one symbol per page: that page's title) and prints again.
6. A PDF is accepted only when every page's top margin text equals its title in that same PDF. After 4 prints with no match, the build fails with `running header: the page headers did not show their section titles after 4 passes` and writes nothing.

The header is in a margin box, so it does not move body text: a usual document settles in 2 prints. The contents step and the header step share one print loop (`src/print-steps.ts`): each print is checked by both, so a contents list and a header settle together.

### Build time

Measured on the 6-page fixture `tests/fixtures/running-header/handbook.md` on 2026-11-13, 5 builds per side, median wall time of the whole `folio build` command:

| Build | Median |
| --- | --- |
| Without the header step (step turned off in code) | 850 ms |
| With the header step (2 prints) | 955 ms |
| Cost of the header step | about 105 ms |

### Limits

- The title is the plain text of the heading, as in the contents list.
- A title longer than the margin box wraps inside it. A title that the box cannot show in full fails the build, because the check compares the full text.
- The HTML file (#17) is the page before the print step, so it holds no counter style and no hidden links. Margin boxes show only in print.
- The check reads text above the `page-margin-top` role. Body text never sits there in a flow page.
- The "did not settle" failure has no test: no fixture is known that makes it happen.

## Footnotes at the page bottom: not built

Footnotes at the page bottom were not built in ticket #21. No method was found that can be checked against the final PDF and fail the build safely within the time of the ticket. Evidence:

- `float: footnote` has no effect in Chrome 158 (table above).
- Margin boxes can show per-page text through the counter style method above, but a margin box has the fixed height of the page margin. A long footnote, or two footnotes on one page, does not fit, and the body area cannot be made shorter on one page only: `@page :nth(n)` has no effect, and a named page forces a page break.
- An absolutely placed element can sit on a chosen page, but it does not take space from the body text, so it covers body text. In a probe, an element placed at `top: (n - 1) x page body height` landed on page n - 1, about 58 pt above the body bottom, so the page offset is not a simple multiple of the page height.

## Decision: endnotes (D63)

The owner decided on 13 Nov 2026 that footnotes are endnotes in the first release (D63). Page-bottom footnotes in a reserved band can come back later as a variant. Ticket #22 builds the endnote form:

- The source writes a note in the Markdown footnote form: a marker in the text (`[^label]`) and the note on its own line elsewhere (`[^label]: text`). The parser reads both with the GFM footnote extension alone (`micromark-extension-gfm-footnote` and `mdast-util-gfm-footnote`), not the whole of GFM.
- The build numbers the markers in the order they are cited, whatever labels the author wrote. A note cited twice keeps one number. Each marker prints as a superscript number that links to its note.
- The notes print in one numbered list after the last body text, under the plain heading "Notes". The heading is not a section: it is not in the contents list and does not change the running header. A page that holds only notes shows the title of the last section in its header.
- A note with several paragraphs prints as several paragraphs under one number. Indent each paragraph after the first by 4 spaces in the source.
- A marker inside a named block (a callout) works as one in running text. A marker in a fenced data body is plain text.
- The source checks fail the build, with file and line, on a marker with no note, on a note that no marker cites, and on a second note with the same label.
- Notes are for flow documents (`report`). In a deck or a one-pager, a marker or a note fails the build with a located error.
- The notes list has no link back to the marker: the parser's back-link is an arrow glyph (↩) that a style font need not have, and a glyph that no style font has fails the fonts embedded check.
- The look of the notes list and the markers names roles only (D14).
