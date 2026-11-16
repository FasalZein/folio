# Converting a press document

A press document is a Markdown file for the retired press command: front matter with `template:`, and HTML blocks such as `<div class="callout">`. folio reads no press form (D2), so you rewrite the press file as a new folio **source**. Use this file at SKILL.md steps 2 and 3; steps 4 to 7 run as written.

## Steps

### A. List the press forms

Run `rg -n '^[a-z_]+:|<[a-z/]|^ *\||^\x60{3}' <press file>` and list each press form it shows, with its line: each front matter key, each top-level HTML block by its class, each `<style>` block, each Markdown table, each fenced block.

Done when every line that the command prints belongs to one form on the list.

### B. Write the new source

Write the folio source as a new file, and keep the press file as it was. Map each form on the list by the tables below. Carry every fact, number and name of the press text into the new source; drop only the press look: colour, box shape, page breaks. When two press blocks hold the same facts, such as a diagram over a table of the same items, write the facts once, in the form that holds more of them.

Done when each form on the list is mapped or is on a dropped list for the step 7 report, each `##` heading of the press file has its place in the new source, and no line of the new source starts with `|`.

## Front matter

| Press key | folio |
| --- | --- |
| `template:` document, report or proposal, or no `template:` key (press used document) | `type: report` |
| `template:` decision-brief | `type: summary` when the text fits two pages, else `type: report` |
| `template:` feature-spec | `type: technical-spec` |
| `title:`, `date:`, `version:` | the same key, the value as written |
| `classification:` | `confidentiality:`; with no `classification:` key, press printed CONFIDENTIAL — INTERNAL USE ONLY, so write that |
| `accent:`, `theme:`, `cover_style:` | the **style** sets colour and cover: choose it at SKILL.md step 2 |
| `toc: true` | a `contents` block right after the `cover` block |
| `subtitle:` | the opening sentence of the body when it adds a fact |
| `company:`, `prepared_by:`, `decision_type:`, `footer_slogan:`, `logo_url:` | the style's **page furniture** replaces the footer; put company and author in the cover's `meta:` line when the brief asks for them, else list them as dropped |

A press document has a cover page unless its build turned the cover off. Give the folio source a `cover` block as its first block in both cases: the hand-made header block of a press report without a cover becomes the `cover` block too.

## Body

| Press form | folio |
| --- | --- |
| `.exec-box` | the first `##` section, named by the box's label line, in short paragraphs that open with the finding |
| `.kpi-strip`, `.metrics`, `.snapshot-grid` | `stat-row`: each item's value, label, and its detail line as the caption; the key stats of the document become the cover's `items:` |
| `.green`, `.red`, `.neg` on a value | the sign in the value (+18%) or the direction in the caption |
| `.callout` with `.warning` | `callout` of type warning |
| `.callout` of any other colour, `.note-box`, `.disclaimer-box` | `callout` of type note |
| the label line of a box (`.callout-label`, `.note-box-label`) | the first line of the callout, in bold and on its own, then a blank line and the text |
| `.timeline` | `timeline` when each period is a month range; else an ordered list |
| `.gate-flow`, `.stage-flow` | `decision-tree` with a `flowchart LR` chain, one node per step, its sub line after a colon in the node text (a stage's number stays out); say the `.active` or `.target` step in the text |
| a D2 diagram (a fence tagged d2) | `decision-tree` when it is boxes and arrows in a chain or a tree |
| `<strong>`, `<em>`, `<p>`, `<br>` | `**words**`, `*words*`, a blank line |
| `.avoid-break`, `.break-before`, `.break-after` | the content without its wrapper; folio breaks the pages of a flow document |
| `.no-print` | nothing: the block goes with its content |
| `<style>` blocks and `style=` attributes | nothing: the style sets the look |
| a line of links to the sections | nothing: the `contents` block lists them |
| ✅ and ⚠️ marks in a table or a list | the word they stand for, such as "product-safe" or "copyleft": the font check fails on a character that the style's fonts lack |

## Press forms with no counterpart

These press forms have no folio component yet: a Markdown table, `.arch-diagram` (a layer stack), `.org-chart`, `.risk-matrix`, `.scenario-table`, `.signature-block`, and a fence for code or for a D2 diagram that is no chain or tree. For each one, follow [new-component.md](new-component.md) to ask for the component, and write the same facts in plain Markdown so this build passes:

- **Table**: one list item per row, the first cell in bold, then the other cells after a colon in column order, without the empty and dash cells. Put the column names in the sentence above the list. A column of plain numbers, one per row, may become a `bar-chart` or `ranked-bar-list` with a **takeaway**.
- **Layer stack**: an ordered list in the press order, each layer's title in bold, then its description.
- **Org chart, risk matrix, scenario table, signature block**: a list with one item per box, row or signer.
- **Fence for code or a D2 diagram**: the facts in a sentence or a list.

The build prints a table, and a fenced block whose tag is no component, as plain lines of text and exits 0. Rewrite each one before step 4, and look for stray `|` lines on every page image at step 5.
