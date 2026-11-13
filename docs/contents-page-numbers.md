# Contents page numbers and bookmarks (ticket #20)

This note records how folio prints the page number of each contents entry, a gap in Chrome (D9), and what it costs in build time.

## Source form

The contents list is a fenced component (D16) with one optional field, `title`. The author writes no entries:

````markdown
```contents
title: Contents
```
````

The fenced form allows a block with no body, so the two-colon form (`::contents`) is not needed. Only the leader lines variant is built (D45).

## Which headings are listed

The list holds the top-level sections of the document body: the `##` headings, one level below the document title (`# Title`). Only headings directly in the body count, not headings inside a component. There is no option to change the level. A document with no `##` heading gets a list with no entries.

## Method

1. Before rendering, the build gives each `##` heading an id and fills each contents list with one entry per heading. Each entry is a link to the heading's id, with an empty page number slot.
2. The print step prints the page to PDF. Because every entry links to its heading, Chrome writes a named destination for each heading id into the PDF.
3. The print step reads that PDF with pdf.js (`unpdf`) and finds the page of each heading from its named destination.
4. If a slot does not show the page found in step 3, the print step writes the found numbers into the page slots and prints again, in the same browser page. Then it goes back to step 3.
5. The print step accepts a PDF only when every number printed in it equals the page of its heading in that same PDF. So the numbers are measured in the final layout, with the contents list and its numbers in place.

When a pass changes the layout (for example a number with one more digit wraps an entry, so the page count changes), the next check sees the difference and prints again. After 4 prints with no match, the build fails with `contents: the page numbers did not settle after 4 passes` and writes nothing. folio never writes a PDF with a wrong number.

A usual document settles in 2 prints: the first with empty slots, the second with the numbers. A document with no contents list is printed once, with no PDF read.

## Bookmarks

Chrome writes PDF bookmarks from the headings (D8) when the PDF is printed with `outline: true`. Chrome writes the outline only in a tagged PDF, so folio also prints with `tagged: true`. Every build now has bookmarks, with or without a contents list. Chrome nests them by heading level: the `#` title holds one bookmark per `##` heading.

## Build time

Measured on the 8-page fixture `tests/fixtures/contents/survey.md` on 2026-11-13, 5 builds per side, median wall time of the whole `folio build` command:

| Build | Median |
| --- | --- |
| Without the contents step (contents block removed) | 975 ms |
| With the contents step (2 prints) | 1033 ms |
| Cost of the contents step | 58 ms |

Measure it again with:

```sh
heavy -- bun scripts/time-contents-step.ts [runs]
```

Both sides print tagged with bookmarks; the cost of tagging itself is not measured here. The cost of the contents step grows with the number of prints and the page count, because each print renders and each check parses the whole PDF.

## Limits

- Only `##` headings are listed; nested chapters and cards (D45) are not built.
- The entry text is the plain text of the heading. Emphasis and links in a heading are not kept in the entry.
- The page number is the PDF page (1-based). It equals the page furniture "n" only while every page is counted from 1 and no page is left out of the count.
- The "did not settle" failure has no test: no fixture is known that makes the numbers change on every pass.
- The method depends on Chrome writing a named destination for each linked id, and an outline only in a tagged PDF (checked on the Chrome build of Playwright 1.65.0). The contents test fails if a Chrome update changes this.
