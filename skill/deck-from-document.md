# A deck made from a document

A **deck** is its own source file (D19). You write it slide by slide from the **document**; the document source stays as it is. These steps come between SKILL.md step 2 and step 3, and the last one adds to steps 4 and 5. Each slide carries one **point**: one finding, decision, set of key numbers, **chart**, timeline or **diagram** of the document.

## Steps

### 1. List the points

Read the document source. Write the list of its points, most important first: the finding or decision that answers the brief leads (answer first). For each point, note the block that carries it in the document: a sentence, a stat row, a bar chart, a timeline, a decision tree.

Done when each `##` section of the document has its points on the list, or a note on why it stays out of the deck.

### 2. Start the deck source

Save the deck source beside the document as `<document name>-deck.md`, so its output folder is its own. Copy the document's front matter, then set `type` to `deck`. The style, title, date, status, confidentiality and `data` stay as the document writes them, unless the brief names others. A `data` path resolves from the source file, so the shared folder keeps it valid.

Done when the deck source holds the front matter and the document's style is the deck's style (or the brief's style, recorded for the report).

### 3. Give each point a slide layout

Run `folio describe` and read its slide layout lines. Choose for each point the **slide layout** whose purpose names the point's block. These rules come from decisions that the layout lines leave out:

- The first slide takes the `cover` layout: the document title, and a subtitle that states the leading point.
- A bar chart takes the `chart` layout, one chart per slide (D81). Its takeaway is the slide title, so the slide needs no other title. The tiles under the takeaway fill the left column: write `highlight: <category>` with the category that the takeaway names, and `total: <figure>` with the document's figure for all categories when it has one.
- A set of key numbers (the document's cover tiles, a stat row) takes the `tile-grid` layout; so do cards.
- One sentence that carries a finding or a decision takes the `statement` layout. For next steps, the first step is the statement and the later steps go in its body region.
- A decision tree goes in a region of the `statement` layout (D90).

The document's own page parts have no slide form: the cover block becomes the `cover` slide and a tile slide, the contents list stays out, and an endnote becomes a line in the speaker notes of its slide.

Done when each point on the list has one layout and each slide carries one point.

### 4. Write each slide

Write each region as a named block of its layout. A block that holds named blocks takes one colon more than they have, so a `tile-grid` region around a grid of cards opens with six colons. A fenced block in a region sits between three-colon fences.

Take each chart, diagram and number from the document **by reference**:

- When the document names a data file, write each number as the same key: `!data <key>` in a fenced block and `:data[<key>]` in running text (D20).
- Copy a fenced block (a bar chart, a timeline, a decision tree, a stat row) whole from the document into its region, with each category, value and takeaway as written. Change a field only to fit the slide, and record the change for the report.

A slide is a fixed page: one point, in few words. A slide title fits one line, about five words; a longer one fails the overflow check. Put the document's supporting sentences for a slide in its speaker notes, under its regions. The notes go only into the PowerPoint file.

````markdown
::slide{layout="statement"}

:::statement
Old Town is our slowest depot.
:::

:::notes
Road works slow Old Town deliveries until December.
:::
````

Done when every number on each slide is the document's number, by data key or by a copied block, and each sentence of the document that you left off the slides is in speaker notes or noted as left out.

### 5. Check the PowerPoint file

After SKILL.md step 4, list the output folder: it holds `<name>.pptx` beside the PDF and the page images. Count the slides in the PowerPoint file with `unzip -l <name>.pptx 'ppt/slides/slide*.xml'`. In step 5, also look at each slide for a point that two slides repeat and a region with a large empty band: merge those slides, or move content between them.

Done when the slide count in the PowerPoint file equals the count of page images and the count of points on the list, and each plain-text notice of the build is in the report with its slide and block.
