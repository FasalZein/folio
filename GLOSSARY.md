# folio

folio turns Markdown into designed documents and decks. These are the words the project uses.

## Language

### Sources and outputs

**Document**:
A Markdown source that becomes A4 pages.
_Avoid_: doc, report (a report is one document type)

**Deck**:
A Markdown source that becomes 16:9 slides. It is its own file, never derived from a document.
_Avoid_: presentation, slides file

**Document type**:
The kind of source: report, summary, one-pager, case study, technical spec, or deck. It sets the page model and the default page furniture.
_Avoid_: template

**Page model**:
How pages are composed. Fixed: the author places content on each page. Flow: content runs on and the engine breaks pages.

**Edition**:
One named build of a source with its own brand kit, data file and partners. The content is the same in every edition.
_Avoid_: variant (a variant is a shape of a component), version

**Project file**:
One settings file in a folder of sources that holds the default document type, style, tone, brand kit and data file.

**Build record**:
A note written beside the outputs that says which folio, style and brand kit versions made them.

**Output**:
One built form of a source: PDF, self-contained HTML, page images, or editable PowerPoint.

### Building blocks

**Role**:
A fixed name for a design value, such as paper, ink, accent, display type, or a spacing step. Components use roles and nothing else.
_Avoid_: token, variable

**Component**:
A named piece of content with a schema, such as a stat row, a callout, or a cover. It works in every style.
_Avoid_: block, widget, element

**Variant**:
A named shape of a component, such as a filled, outlined, or ruled card. Variants belong to the component and are open to every style.
_Avoid_: theme override, skin

**Page furniture**:
Components that belong to the page and not to the text: running header, running footer, page number, marks, stamps, logo placement.
_Avoid_: chrome, boilerplate

**Slide layout**:
A named arrangement of regions on a slide, such as cover, statement, or two columns.
_Avoid_: slide template, master

**Catalogue**:
The full set of roles, components, variants and slide layouts that folio ships.
_Avoid_: library, design system

**Diagram**:
A drawing of parts and how they relate: steps, lanes, layers, a timeline, a tree. It shows structure, not plotted numbers.
_Avoid_: graph, figure

**Grid diagram**:
A diagram whose parts sit in rows and columns that folio sets, such as a step flow, a timeline, a risk matrix, or nested circles.
_Avoid_: grid-shaped diagram

**Flow diagram**:
A diagram of nodes joined by lines, such as a decision tree, an org chart, or a sequence. Its nodes look like the style's cards, pills and chips.
_Avoid_: graph, graph-shaped diagram, flowchart

**Chart**:
Numbers plotted as marks: bars, lines, a donut. It is not a diagram.
_Avoid_: graph, plot

**Takeaway**:
The one sentence that states what a chart shows. Every chart has one.
_Avoid_: caption, insight

**Data table**:
Rows and columns written as a Markdown pipe table. Its first row is the header row.
_Avoid_: grid (a grid lays out cards)

**Picture**:
A photo or drawing placed from a file, with a short description. It comes from the owner or is made with the imagegen skill.
_Avoid_: image (folio's images are the page images it writes)

**Endnote**:
A note printed at the end of the document, linked from a marker at the place of citation. The style draws the marker as a number or a chip.
_Avoid_: footnote (folio prints no notes at the page foot)

**Evidence label**:
An optional mark on a claim: Verified, Stated, Inferred, Unknown, or Contradicted.

### Look and brand

**Style**:
A full look, held as data: a value for every role and one variant per component.
_Avoid_: theme, template, skin

**Brand kit**:
One company's brand: colour and font role values, logo files, and voice rules. It sits on top of a style.
_Avoid_: brand pack, theme, house style

**Tone**:
One of three colour settings inside a style: light, dark, or accent. A slide or a fixed full page can switch tone.
_Avoid_: mode, dark theme

**Partner**:
A second company on a source. It lends only its logo and name; the lead brand kit sets everything else.
_Avoid_: co-brand kit, second kit

**Voice**:
The copy rules, banned items and standard texts of a brand kit.

**Logo**:
A brand kit's mark, held as a light file and a dark file.

**Kit register**:
The user's list that maps a brand kit name to its folder.
_Avoid_: kit index

**Sample sheet**:
A short built set of pages and slides that shows a style or a kit for the owner to judge.

**Proof set**:
The real documents that folio must rebuild before the first release counts as done.
