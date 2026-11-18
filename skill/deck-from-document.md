# A deck made from a document

A **deck** is its own source file (D19). You write it slide by slide from the **document**; the document source stays as it is. Steps 1 to 4 take the place of SKILL.md step 3; step 5 adds to SKILL.md steps 4 and 5. Each slide carries one **point**: one finding, decision, set of key numbers, **chart**, timeline or **diagram** of the document.

## Steps

### 1. List the points

Read the document source. Write the list of its points, most important first: the finding or decision that answers the brief leads (answer first). For each point, note the block that carries it in the document: a sentence, a stat row, a bar chart, a timeline, a decision tree.

Done when the list holds the leading point (the cover slide), the cover block's tiles, and the points of each `##` section, or a note on why one stays out.

### 2. Start the deck source

Save the deck source beside the document as `<document name>-deck.md`, so its output folder is its own. Copy the document's front matter, then set `type` to `deck`; keep every other key as the document writes it, unless the brief names another value. A `data` path resolves from the source file, so the shared folder keeps it valid.

Done when the deck source holds the front matter and the document's style is the deck's style (or the brief's style, recorded for the report).

### 3. Give each point a slide layout

Run `folio describe` and read its slide layout lines. Choose for each point the **slide layout** whose purpose names the point's block. These rules come from decisions that the layout lines leave out:

- The first slide takes the `cover` layout: the document title, and a subtitle that states the leading point. The subtitle carries the leading point, so it takes no slide of its own.
- On a `chart` slide (D81), the tiles under the takeaway fill the left column: write `highlight: <category>` with the category that the takeaway names. When the document has one figure for all categories (a total, an average or a median), write `total: <figure>` and `total-label: <what it measures>`.
- The cover block becomes the `cover` slide and a `tile-grid` slide whose `stat-row` takes the cover's items as written. Its title says what the numbers show together. The cover's label, if any, becomes a `:label[...]` line above the cover slide title. A section that repeats the cover's numbers goes into the speaker notes of the tile slide.
- For next steps, the first step is the `statement` and the later steps go in its body region.
- A data table takes the `data-table` layout (D108): its point as the title, the pipe table in its table region, and its source line under the table. A table in any other region fails the build.
- A decision tree, a ranked bar list or nested arcs goes in the `statement` region of the `statement` layout; folio places a decision tree as Pele does (D90).

The contents list stays out of the deck, and an endnote becomes a line in the speaker notes of its slide.

Done when each point on the list has one layout and each slide carries one point.

### 4. Write each slide

Write each region as a named block of its layout. A block that holds named blocks takes one colon more than they have, so a `tile-grid` region around a grid of three-colon cards opens with five colons. A fenced block in a region sits between three-colon fences.

Take each chart, diagram and number from the document **by reference**:

- When the document takes a number from its data file by key, write the same key on the slide (D20).
- Copy a fenced block (a bar chart, a timeline, a decision tree, a stat row) whole from the document into its region, with each category, value and takeaway as written. Record for the report each field you add or change to fit the slide.

A slide is a fixed page: one point, in few words. Put the document's supporting sentences for a slide in its speaker notes, under its regions. The notes go only into the PowerPoint file, as the slide's speaker notes.

````markdown
::slide{layout="statement"}

:::statement
Old Town is our slowest depot.
:::

:::notes
Road works slow Old Town deliveries until December.
:::
````

Done when every number on each slide is written as the document writes it (by its data key when the document has a data file, else copied with its unit and period), and each sentence of the document that you left off the slides is in speaker notes or noted as left out.

### 5. Check the PowerPoint file

After the build, count the slides in the PowerPoint file with `unzip -l <name>.pptx 'ppt/slides/slide*.xml'`, and read the speaker notes of slide n with `unzip -p <name>.pptx ppt/notesSlides/notesSlide<n>.xml`. When you look at the page images, also look for a point that two slides repeat: merge those slides.

Done when the slide count in the PowerPoint file equals the count of page images and the count of points on the list, and the text of each `:::notes` block is in the notes of its own slide.
