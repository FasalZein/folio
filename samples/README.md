# Sample sources

`folio sample <style>` builds these two sources in a named style (D33, D71), and `folio sample [<style>] --kit <kit>` with a brand kit (D120): `sheet.md` is the A4 document (cover; text page with a decision tree; stats page with big number tiles, a ranked bar list with a big total, and nested arcs) and `deck.md` the three slides (tile grid, chart with takeaway, timeline). The text is invented and names no company; it is the text of the approved Gulf prototype sheet.

Each source names `style: gulf` in its front matter. The command writes a copy of each source with the named style into the sample folder, so the copy rebuilds with `folio build`.
