# folio: Markdown to designed documents and decks

Status: approved by the owner, 13 Nov 2026. Decisions D52 to D62 were added the same day. D63 and D64 were added during the first build, also on 13 Nov 2026. D65 to D77 (the look of diagrams and charts, the confirmed source forms, the approved Gulf design, and the PowerPoint theme slots) were added at the start of the second stage, on the same day. D103 to D128 (tables, brand kits, pictures) were added on 16 Nov 2026.
Owner decisions were taken in a grilling session on 13 Nov 2026. Items marked **(architect)** were decided by the architect and are open to change at approval.

Research behind this specification (local notes, not part of the repository):

- `~/.pi/artifacts/doc-pipeline/research/01-pipelines-and-authoring.md` (tools, syntax, Chrome paged media)
- `~/.pi/artifacts/doc-pipeline/research/02-prior-attempts.md` (17 earlier set-ups)
- `~/.pi/artifacts/doc-pipeline/research/03-editable-pptx.md` (PowerPoint)
- `~/.pi/artifacts/doc-pipeline/refs/INVENTORY.md` (49 visual references; replaced for diagrams and charts by D65)
- `~/.pi/artifacts/folio/look-grill/owner-refs/` (the owner's five images) and `~/.pi/artifacts/doc-pipeline/refs-2/INVENTORY.md` (40 published diagrams and charts)
- `/Users/tothemoon/LHX/docs/design/DESIGN.md` and the round 3 prototype (the Gulf look)

Terms in **bold** on first use are defined in `GLOSSARY.md`.

## Problem Statement

The owner makes documents and decks for several companies. Each one is built by AI agents, and each one starts from nothing.

- Seventeen separate set-ups exist across GII, Bayland, LHX, Rajanaya, GEMS and press-cli. Code moves between them by copy and paste. The PowerPoint converter exists in 3 copies, the PDF export script in 3, the GII logo files in 11.
- Every set-up rebuilt the page shell, fonts, palette, footer, page numbers, logo placement, export script and its own check script. The owner says most of his time goes into this first set-up.
- press-cli, the one general tool, makes documents with no design. Its components are raw HTML classes typed into Markdown.
- A brand is never one object. GII has 3 to 4 dark greens and 4 font sets across attempts. Bayland has 3 greens and 4 logo files.
- The PowerPoint files are not editable. Each slide is one picture with text boxes on top. No file has a slide master, a theme, a native table or a native chart.
- Numbers are typed into templates and go stale. Two projects each built their own fact check.
- The owner wants many looks, and the freedom to give any company any look, without a design session per document.

## Solution

folio is one command-line pipeline and one agent skill.

An agent writes a **document** or a **deck** in Markdown with checked **components**. The source names a **style** (a look) and a **brand kit** (one company's colours, fonts, logo and voice). folio checks the source, builds it, and writes:

- PDF: A4 portrait documents and 16:9 decks
- one self-contained HTML file
- page images (PNG)
- editable PowerPoint for decks, with a real theme, slide master, native text, shapes, tables and charts

The agent then looks at every page image and fixes what is wrong.

A style is only data, so new styles are generated from a reference image and judged by the owner on a sample sheet. A kit is made once per company from a website, existing documents, or a brand guide. A new company or a new document costs minutes.

folio replaces press-cli and the branded-docs skill. Both retire when the proof set passes.

## User Stories

Authoring

1. As the owner, I want an agent to turn my Markdown into a designed A4 PDF, so that I stop building a pipeline per document.
2. As the owner, I want the same tool to make 16:9 decks, so that documents and decks share one look.
3. As an agent, I want to write Markdown only, so that I never hand-write HTML or CSS for a document.
4. As an agent, I want text components written as named blocks and data components written as fenced data blocks, so that each has one clear form.
5. As an agent, I want the build to reject a wrong component with file, line and reason, so that I can fix it without guessing.
6. As an agent, I want the build to reject raw HTML, so that every document stays portable across styles and outputs.
7. As an agent, I want a chooser that maps content to components, so that I pick the right component for a stat, a comparison, a process or a risk.
8. As an agent, I want to read the fields of one component on demand, so that my context holds only what I use.
9. As an agent, I want a document type (report, summary, one-pager, case study, technical spec, deck) to set the page model and the default page furniture, so that I do not configure them by hand.
10. As an agent, I want long reports and specs to flow across pages, so that an edit does not force me to place every page again.
11. As an agent, I want one-pagers, case studies and decks to use fixed pages, so that each page is composed and checked for fit.
12. As an agent, I want a deck to be its own file with a named layout per slide, so that slides are written as slides and not derived from report text.
13. As an agent, I want a deck to reuse the diagrams, charts and data of its document, so that numbers and figures match.
14. As an agent, I want speaker notes per slide, so that detail lives in notes and not on the slide.
15. As the owner, I want values to come from a data file by key, so that a number is written once.
16. As an agent, I want the build to fail on a missing data key, so that no page shows an empty or stale value.

Page furniture and catalogue

17. As the owner, I want running headers, footers, page numbers, confidentiality marks, status stamps and logo placement to come from the document type, the style and the kit, so that nobody builds them again.
18. As a reader, I want a cover on long documents and a title-and-answer header on short ones, so that I see the answer first.
19. As a reader, I want a contents page with page numbers and PDF bookmarks, so that I can move through a long document.
20. As a reader, I want footnotes and a source line, so that I can trace a claim.
21. As the owner, I want a full catalogue (about 95 items: roles, page furniture, text, numbers, charts, tables, diagrams, cards, slide layouts), so that agents rarely lack a piece.
22. As a research author, I want optional evidence labels (Verified, Stated, Inferred, Unknown, Contradicted) that read in greyscale, so that readers see how strong each claim is.
23. As an agent, I want a defined path when the catalogue lacks a piece, so that I request a new component or variant and do not improvise.

Styles

24. As the owner, I want a document to pick a style by name, so that the look is a one-line choice.
25. As the owner, I want a style to be a small data file, so that hundreds of styles can exist.
26. As the owner, I want every component to work in every style, so that changing style never breaks a document.
27. As the owner, I want to generate a style from a reference image or a few words, so that new looks do not need a design session.
28. As the owner, I want to judge a generated style on a sample sheet, so that only looks I approve enter the library.
29. As the owner, I want to mix two styles (colour and type from one, shapes from another), so that I get new looks from ones I already like.
30. As an agent, I want to find a style by mood words and get a short list with sample images, so that I never read style files or a long index.
31. As a design agent, I want to add a variant to a component, so that every style can use the new shape.

Brand kits

32. As the owner, I want one kit per company with one approved value per role, so that the brand is the same in every document.
33. As the owner, I want an agent to build a kit from a website, from existing documents or decks, or from a brand guide, so that I do not type tokens.
34. As the owner, I want the agent to ask me when sources disagree (for example four GII greens), so that I choose the right value once.
35. As the owner, I want to approve a kit on a sample page, so that a wrong colour or font never reaches a real document.
36. As the owner, I want kits to live in each company's own folder, so that private brand material stays out of the folio repository.
37. As the owner, I want a kit to carry voice rules (for example no em dashes for GII), so that copy rules follow the company and not the tool.
38. As the owner, I want any kit to work with any style, so that a company can wear any look.

PowerPoint

39. As the owner, I want a deck as PowerPoint where every text, shape, table and chart is native, so that a colleague can edit any part.
40. As a colleague, I want to change the theme colour or font in PowerPoint and see the whole deck follow, so that I can restyle without the pipeline.
41. As a colleague, I want "Edit Data" to work on charts, so that I can update numbers.
42. As a colleague, I want diagrams as grouped native shapes with real text, so that I can move, recolour and retype them.
43. As the owner, I want the PowerPoint text to match the PDF text slide by slide, so that the two outputs never disagree.

Checks

44. As the owner, I want the build to fail on clipped or overflowing content, missing fonts, wrong page size, or placeholder text, so that bad output never ships.
45. As the owner, I want contrast and greyscale checks, so that documents print well.
46. As an agent, I want page images after each build, so that I can look at every page and fix it.
47. As a maintainer, I want reference images of every component in every designed style, so that a change that breaks a look fails the test run.
48. As a maintainer, I want a check that no component names a raw colour, font or size, so that the style contract holds.

Retirement

49. As the owner, I want press-cli and branded-docs retired after the proof set passes, so that one tool remains.
50. As an agent, I want a short guide for converting a press document, so that old documents can be rebuilt when needed.

Added after approval

51. As the owner, I want a deck to be dark, light or accent coloured per slide inside one style, so that section and statement slides stand out.
52. As the owner, I want a joint document to carry a partner's logo beside the lead brand, so that co-branded documents need no new kit.
53. As the owner, I want one source to build several editions with different kits and numbers, so that I write the content once.
54. As the owner, I want each build to record which folio, style and kit versions made it, so that I know why a rebuild looks different.
55. As the owner, I want the agent to ask me for type, style and kit once per project, so that later documents in that project need no questions.
56. As a reader using a screen reader, I want images to carry a description, so that the PDF is usable without sight.

Added for tables, kits and pictures (16 Nov 2026)

57. As an agent, I want to write a table as a Markdown pipe table, so that a table needs no new syntax.
58. As a reader, I want a long table to continue on the next page under its header row, so that I can read every row.
59. As a colleague, I want a table on a slide to be a native PowerPoint table, so that I can edit its cells.
60. As an agent, I want to place a picture with a Markdown image and a description, so that every picture has alternative text.
61. As the owner, I want a low-resolution picture to fail the build, so that no print shows a blurred picture.
62. As the owner, I want the GII kit to give any style GII's colours, fonts and logo, so that GII documents look like GII.
63. As the owner, I want the build to fail on an em dash in a GII document, so that GII's copy rules hold.
64. As the owner, I want GII citations to show as chips, so that documents match GII's citation look.

## Implementation Decisions

### Scope and names

- **D1. Name.** The project, the command and the skill are named `folio`. Repository: private `FasalZein/folio`, local at `/Users/tothemoon/Dev/AI/Skills/folio`.
- **D2. Clean break from press-cli.** No compatibility layer. Old press documents are rewritten on demand with a short conversion guide in the skill.
- **D3. branded-docs is absorbed.** GII and Bayland become brand kits in the first release, and the branded-docs skill retires with press-cli.
- **D4. First release is the full catalogue.** No real document is built with folio before the catalogue, the six styles, the two kits and the proof set are done. The owner accepted that the InvestaX set waits.
- **D5. Document types in the first release:** report, summary (two pages), deck, one-pager, case study, technical spec. English only, left to right.
- **D6. Formats in the first release:** A4 portrait and 16:9. Other sizes later.

### Architecture

- **D7. TypeScript on Bun.** Pele and Chrome control are JavaScript. A Rust engine would need a second toolchain for diagrams.
- **D8. HTML and CSS printed by headless Chrome.** No Gotenberg and no Docker. Chrome supplies page size, named pages, margin boxes, page counters, PDF bookmarks and font subsets. **(architect)** Chrome is driven through Playwright with a pinned Chrome build, as the Bayland factsheet generator already does on Bun.
- **D9. Build steps for what Chrome lacks.** Chrome has no section titles in running headers, no page numbers in a contents list, and no page-bottom footnotes. folio covers these in its own build step (a second pass for contents page numbers is expected). This step is untested. It is proved in an early ticket before flow documents depend on it. Paged.js and Vivliostyle are not used.
- **D10. Define once, render many ways.** A component is a definition: a name, a schema for its content, its allowed variants, and one renderer per output. Renderers only map and render. Reference: the layering in `vercel-labs/ui`.
- **D11. Two renderers per component: HTML and PowerPoint.** Both read the same content, the same style values and the same slide grid. Chrome is never the source of PowerPoint coordinates. Tools that copy measured browser boxes into PowerPoint all report text reflow and font failures.
- **D12. Renderer-neutral content.** Component content is plain data so that a Word renderer can be added later. Word is not built in the first release.
- **D13. Slide grid.** A slide is a 1920 by 1080 stage with named regions per layout. Both renderers place content by region.
- **D14. Layer rule, enforced.** Components use roles only. A repository check fails when a component names a raw colour, font family or size.

### Authoring

- **D15. Markdown only.** Agents never write HTML or CSS for a document. The checker rejects raw HTML. A missing piece becomes a new component or variant in the library.
- **D16. Two component forms** (a third, the inline component, is D77)**.** Components that hold text are named blocks with attributes (`:::callout{type="warning"}` ... `:::`). Components that hold data (charts, diagrams, stat rows, tables of numbers) are fenced blocks with a language tag and a short data body. **(architect)** Parsing uses the unified and remark family with generic directives.
- **D17. Schema check with located errors.** Every component is checked against its schema before any rendering. An error names the file, the line, the component, the field and the reason.
- **D18. Front matter.** A source names its document type, style, kit, and optional data file, plus title, date, status, version and confidentiality mark. **(architect)**
- **D19. A deck is its own file.** Each slide names a layout. Slides are not derived from a document. The skill tells the agent how to write a deck from a document. A deck may include diagrams, charts and data from its document by reference.
- **D20. Data file references.** A source may name a data file. Text, stat tiles, tables and charts take values by key. A missing key fails the build. Working out the numbers is outside folio.
- **D21. Help on demand.** The command prints the fields, variants and one example of a component from its schema. The skill never carries the full component reference.

### Page model

- **D22. Two page models, set by document type.** Deck, one-pager and case study use fixed pages: the agent decides what is on each page, and a page that overflows fails the check. Report, summary and technical spec flow: Chrome breaks pages under break rules, with fixed full pages for cover, section opener and closing page.
- **D23. Page furniture is part of the catalogue.** Running header, running footer, page number, confidentiality mark, status and version stamp, logo placement, footnotes, source line and side tab are components with variants. The document type sets defaults. The style sets their shape. The kit sets logo and names.
- **D24. Openings.** Long documents get a cover. Short summaries get a title-and-answer header.

### Styles and kits

- **D25. Style and kit are separate.** A style is a full look. A kit is one company's brand. A document picks one of each. A kit may name a default style.
- **D26. A style is data only.** A style file holds a value for every role and one variant choice per component. It holds no code and no CSS. A new shape is added to the shared component as a variant.
- **D27. Roles are a fixed list.** Colour roles (paper, ink, muted, line, card, tile, panel and its text colours, accent, status and evidence colours), type roles (display, title, heading, body, label, number), spacing steps, radius, line weight, page grid and page geometry. Tables use digits of equal width.
- **D28. Kit contents.** One token file (colour and font role values), font files, logo files (light and dark), and a voice file (copy rules, standard texts such as disclosures). A kit overrides only colour, font and logo roles of a style.
- **D29. Kit home.** A kit lives inside its company's own folder. **(architect)** folio keeps a small user-level register that maps a kit name to its path. A source may also give a path.
- **D30. Kit intake.** The skill builds a kit from a website address, from existing documents or decks, or from a brand guide or token file. When sources disagree the agent asks the owner. The owner approves the kit on a sample page.
- **D31. Fonts.** Styles and kits carry font files. The build fails when a font may not be embedded (the font's own embedding flag) or is missing. Style fonts are SIL OFL fonts from the Google Fonts repository.
- **D32. Six styles in the first release.** Designed with the owner in prototype rounds: Gulf (decided: Hanken Grotesk, teal panels, sand cards, grey paper ground, one dark highlight card; revised by D70), "Black, white and one hot accent", and "Research data deck". Generated as the first test of the generator: "Deep green institutional", "Pastel tile grid", and "Editorial serif".
- **D33. Style generation.** A command takes a reference image or a few words. A helper agent (worker or design-builder) drafts the style file in its own session. folio builds a sample sheet (cover, text page, stats page, three slides), runs the checks, and the owner judges the sheet. Styles can be generated in batches from a folder of references.
- **D34. Style mixing.** **(architect)** A new style can be made from two: colour and type roles from one, variants from the other. A style may also extend another and override a few values. The result is a named style that must pass the same checks. A document does not override style values inline.
- **D35. Style search.** Each style has one index line (name, mood words, suited use) and a sample image. The command returns a short list for given mood words. Agents do not read style files or the whole index.

### Diagrams and charts

- **D36. Grid-shaped diagrams are folio components** (named grid diagrams by D67) (step flow, process chain, who-runs-what, layers, risk matrix, side-by-side models, timelines, roadmap grid, nested circles). They render as HTML and as native PowerPoint shapes.
- **D37. Graph-shaped diagrams come from Pele** (changed by D66: Pele only places them; named flow diagrams by D67) (decision tree, org chart, sequence, state, swimlane, mindmap), rendered to static SVG at the column width and themed from roles. Pele is a dependency (MIT). Known rules: unique id prefix per diagram, rounded nodes over diamonds, `end` is a reserved class name.
- **D38. Pele diagrams become native shapes in PowerPoint.** (Changed by D66.) A converter turns the SVG into grouped native shapes, real text boxes and editable lines. Lines are not glued to boxes. Proved in the spike.
- **D39. Charts.** **(architect)** In HTML, charts are drawn as SVG by a chart library themed from roles (ECharts is the first candidate, already used on Bun in the Bayland factsheet generator). In PowerPoint, charts are native chart objects with embedded data. The two match in data and role colours, not pixel for pixel. D68 and D69 set the look.
- **D40. Pictures stay pictures.** Photos, logos and icons are images in every output.

### PowerPoint

- **D41. Native output.** The PowerPoint theme (colour slots, heading and body fonts) and one slide master with real placeholders per layout are generated from the style and kit. No template file exists per style.
- **D42. Text rules.** Text is measured with the real font file. Line spacing is written in points. Autofit is off for layout text. Fonts are embedded where the licence allows.
- **D43. Library behind one interface.** The PowerPoint renderer writes through a thin internal interface. The spike tries pptx-ts 5.0.0 first and keeps PptxGenJS 4.0.1 as the fallback.
- **D44. Spike first.** The first build ticket is a one-day spike: 3 styles, 4 layouts (cover, two columns, fact, image right), one chart, one table, one Pele diagram converted to shapes. It passes when every text box has the same line count in the Chrome render and the PowerPoint render, a theme change in PowerPoint restyles every slide, and the converted diagram is editable. If it fails, work stops and the owner decides again before the catalogue is built.

### Catalogue (first release)

- **D45. The catalogue.** Every item works in every style. Each has variants where the references showed more than one shape.
  - Page furniture: running header, running footer, page number, confidentiality mark, status and version stamp, logo placement, footnotes, source line, side tab, cover (panel, full colour, type only), title-and-answer header, contents (leader lines, nested chapters, cards), on-this-page box, section opener (plain, chapter number, with stats), closing page, disclosures block, signature block.
  - Text: lead paragraph, highlighted words in a title, quote, pull stat in a sentence, callout, side note, numbered principles list, icon list, numbered chip list, problem chip list, requirement checklist, pros and cons, questions and answers, glossary, sources.
  - Numbers: stat row, stat tile with change and trend line, stat grid on a dark panel, ruled stat list, big number, key-facts card, scorecard, cost build-up bar, number table with range bars, ranked bar list, rank-change table, ring progress.
  - Charts: bar, horizontal bar, stacked bar, line, bar with line, donut with legend table, small multiples, chart with big annotation, before-and-after band.
  - Tables: data table, comparison table with ticks, key terms table, priority table, evidence table.
  - Diagrams drawn by folio: see D36.
  - Diagrams from Pele: see D37.
  - Cards and blocks: highlight cards, image cards with caption, numbered columns, method columns, option cards, team grid, logo strip, contact cards, action panel, ask block.
  - Evidence pack (optional): label chip with shape glyph, evidence mix bar, evidence callout. Open items in diagrams use a dashed ink outline; red is kept for Contradicted.
  - Slide layouts: cover, agenda, section, statement, big number, stat row, two columns, three cards, many columns, chart with takeaway, headline with chart, table, timeline, process, quote, image left, image right, full image, tile grid, team, comparison, closing.
- **D46. Held for later:** map callout, icon-array pictogram, mosaic chart, sankey, radar and treemap charts, letter page with signature, brand swatch tiles.

### Skill and craft

- **D47. One skill with reference files per job.** The core is short: the workflow (write, check, build, look at every page, fix), the component chooser by content, and the print craft floor. Reference files cover: writing a deck from a document, building a kit, generating and mixing styles, requesting a new component or variant, converting a press document. Evidence-label rules are optional and loaded only for research documents. Copy rules such as "no em dashes" come from the kit's voice file, not from the skill.
- **D61. The skill is written with writing-for-agents.** Every skill file and reference file follows the owner's `writing-for-agents` skill: steps that end on a checkable completion criterion, reference pushed behind pointers by branch, the glossary words as leading words, positive wording, and no line that restates what the command's own help prints. Each skill ticket names this decision.
- **D62. Build tickets run on Opus workers.** The owner asked for this on 13 Nov 2026.
- **D48. Craft layer split by job.** The skill carries its own short print craft floor; each rule names the design skill it came from. New styles, variants and components are built by the design and design-builder agents through design-craft and design-qa.
- **D49. Document surface in design-skills.** One ticket adds a page-and-slide surface to the design-skills repository: page geometry as input, the kit beside DESIGN.md, per-page overflow in place of responsive checks, and the changed surface check. This is the only work outside the folio repository besides the two retirements.
- **D50. Skill text follows the schemas.** The component chooser table and the on-demand help are generated from the component definitions, so the skill cannot drift from the code.

### Retirement

- **D51.** When the proof set passes: the press-cli skill and the branded-docs skill are removed from the agent skill folders, the press-cli repository is archived, and their notes point to folio. Approval of this specification is the owner's approval for those edits at that time.

### Added after approval (round 8, 13 Nov 2026)

- **D52. Tones.** Every style defines three tones: light, dark and accent. Each tone gives a value to every colour role. A source picks a base tone. Any slide or fixed full page can switch tone. Flow pages keep the base tone.
- **D53. Partners.** A source has one lead kit, which sets colours, fonts and voice. Other kits can be named as partners. A partner lends only its logo and name, placed by the cover and the footer.
- **D54. Editions.** A source can list named editions. Each edition names a kit, a data file and optional partners. One command builds every edition or one named edition. The content is written once.
- **D55. Build record.** Each build writes a record beside the outputs: the folio version, the style and kit with their versions, the data file, and the time. A later build with newer versions says what changed since the record. Kept outputs are never rewritten by folio. There is no hard lock and folio does not keep old versions of components.
- **D56. Ask once per project.** A folder of sources can hold one project file with the default document type, style, tone, kit and data file. When it exists the agent uses it. When it does not, the agent proposes a type, three styles with sample images, and a kit, asks the owner once, and saves the answer in the project file.
- **D57. Icons. (architect)** One open-licence icon set ships with folio. Components name icons from it. A kit can add its own icons.
- **D58. Images. (architect)** A source points at image files by path. A missing image fails the build. Every image needs a short description, which is also written into the PDF and the PowerPoint as alternative text.
- **D59. Output place. (architect)** Built files go in an output folder beside the source, named after the source and the edition.
- **D60. Install check. (architect)** The skill installs like the owner's other skills. Its first step checks that the folio command, Chrome and the fonts are present and says how to fix what is missing.

### Added during the first build (13 Nov 2026)

- **D63. Footnotes are endnotes in the first release.** The owner decided this after ticket #21 showed that Chrome 158 cannot put a note at the bottom of the page where it is cited in a way the build can check (evidence: `docs/running-header-and-footnotes.md`). A source writes a note in the Markdown footnote form. The notes print at the end of the document, with a linked marker at each place of citation. This changes D9: the build step covers contents page numbers and running section titles, both proved (#20, #21), and no longer covers footnotes. Where D23 and D45 say footnotes, read endnotes. Page-bottom footnotes in a reserved band can come back later as a variant.
- **D64. PowerPoint is the only target for the editable deck file.** The owner decided on 13 Nov 2026 that Keynote and Google Slides are not needed. folio does not test or promise how the PowerPoint file behaves there. This removes the Keynote and Google Slides part of the spike hand check (#6).

### Added at the start of the second stage (13 Nov 2026): the look of diagrams and charts

The owner judged the spike slides: the diagram is too small, its lines and text are too thin, and its boxes are plain; the chart looks like a default Excel chart, shows no values and no takeaway, and is plain next to the references. He also rejected the first reference set for diagrams and charts. D65 to D71 are his decisions from that session.

- **D65. References for the look.** Five images from the owner lead on shape for the whole Gulf **sample sheet** (`~/.pi/artifacts/folio/look-grill/owner-refs/`). A second set of 40 published figures is the craft reference for flow diagrams and charts only (`~/.pi/artifacts/doc-pipeline/refs-2/INVENTORY.md`): one accent on grey nodes, labels on the lines and bars, pale lanes with no borders, one line weight. The first set of 49 no longer guides diagrams or charts.
- **D66. folio draws every diagram.** Each diagram is drawn by folio in HTML and in PowerPoint from the same diagram data (D11). For a **flow diagram**, Pele only places the nodes and lines; folio does not use Pele's drawing. Nodes are the style's own card, pill and chip variants. A diagram is sized to fill its region. Lines take the style's line weight role. **(architect)** The build fails when diagram text is smaller than the style's smallest type role. This changes D37 and D38: the PowerPoint shapes come from the diagram data, not from a conversion of Pele's SVG drawing. Lines are still not glued to boxes.
- **D67. Words.** A **grid diagram** is placed by folio's own grid (the list in D36). A **flow diagram** is placed by Pele (the list in D37). Where this specification says grid-shaped or graph-shaped, read grid diagram or flow diagram. The owner's word "graphs" covers diagrams and **charts**; folio text avoids it.
- **D68. Chart look.** In PowerPoint a chart stays a native chart with embedded data (D39). It has no grid lines and no legend box. Values sit on the marks, and each series is labelled in place. The big total, the highlight and the **takeaway** are folio text beside the chart, not parts of the chart object. The HTML chart follows the same rules. A chart type that the owner rejects on the sample sheet becomes folio-drawn native shapes and loses Edit Data for that type. Owner decision after the PowerPoint hand check (#46, 15 Nov 2026): the bar chart stays a native chart (Edit Data works; D91 for the axis font).
- **D69. A takeaway is required.** Every chart carries a takeaway sentence. Small multiples share one. A chart with no takeaway fails the schema check (D17).
- **D70. Gulf, revised.** This replaces the Gulf description in D32. Gulf keeps Hanken Grotesk and the grey paper ground (#f3f4f5). Its shapes follow the owner's five images: large rounded cards in a bento grid, pill and bracket labels, big numbers in tiles, big tight titles with a grey or highlighted part. Gulf has one strong accent on a neutral ground: teal. The deep teal panel is the one dark card, pale teal is its tint, and the sand cards turn neutral. The radius values grow; the design round sets them and the owner judges them on the sample sheet. The sample sheet holds no image tiles.
- **D71. Sample sheet gate.** The Gulf sample sheet is the first work of the second stage. It shows a decision tree, a timeline with pill bars, nested arcs, a bar chart with a takeaway, and a ranked bar list with a big total, beside the pages and slides of D33. No other diagram or chart ticket is built until the owner accepts the sheet. Risk 6 closes when he does.
- **D72. Source forms confirmed.** The owner confirmed three forms that the first stage built: data references (`:data[key]` in text, `value: !data key` in a fenced body, a YAML data file; D20), the deck source forms (`::slide{layout="..."}`, `:::` regions and `:::notes`; D19), and `--style` on the command as an override of the front matter style (D18).
- **D73. Slide type scale.** **(architect)** The owner approved slides whose type is 1.5 times the A4 size (design round for #23). A style holds one slide type scale value, and the deck build applies it to every type role on a slide, so components on a slide scale with the text around them. Gulf's value is 1.5. A style keeps one value per type role; there are no separate slide type roles.
- **D74. Gulf, approved.** The owner approved the Gulf prototype sample sheet on 13 Nov 2026: "I approve the Gulf sample sheet". The design note beside the Gulf style holds the approved role values, variants, diagram rules and chart rules, and the build tickets follow it. From that round: the takeaway is the title of the chart block; the highlight and the big total are tiles beside the chart (this sharpens D68); the nested arcs shape holds at most four arcs; the Gulf bar chart has one series with one highlighted bar, and its other marks use the tint, so a Gulf chart never drops its value labels. Not designed yet: the dark and accent tones of Gulf (D52).
- **D76. PowerPoint theme slots.** **(architect)** A style has more colour roles than a PowerPoint theme has colour slots (12). The slots carry the surface and text roles: dark 1 ink, light 1 paper, dark 2 panel, light 2 card; accents 1 to 6 accent, tile, muted, line, panel-muted, panel-ink; hyperlink accent; followed hyperlink muted. A theme change in PowerPoint restyles all of these. Status and evidence colours are written as fixed colours, because their meaning must not change when a colleague changes the theme (red stays for Contradicted, D45). The check for literal colours allows only those values. This refines D41 and rule 2 of D44.
- **D77. Inline components.** **(architect)** D16 names two component forms. A third exists: an inline component, written as a text directive inside running text or on its own line. `:data[key]` was the first (D20, D72). The label is `:label[words]` on its own line directly above a heading or a slide title; the style draws it as a pill or in brackets. The title highlight is `:mark[words]` inside a heading or a slide title; the style draws it as a grey part or as a marker. Either one in another place fails with file, line and reason (D17). A card's own first-line label stays plain text.
- **D78. Cover content.** The owner decided on 13 Nov 2026 (#31): the cover block can hold stat items like the stat row (label, value, caption), drawn as the row of tiles under the panel, with the first tile in the tint; a cover with no items keeps the full panel. The cover block can also hold a free-text label (the bracket label at the top of the panel) and a meta line; when they are absent, the label is the confidentiality mark and the meta line is date · status · version (D18). The front matter title can hold `:mark[words]` (D77): the cover draws those words as the grey part, and the contents list, running header and PDF bookmark show the whole title once.
- **D79. Timeline data.** The owner decided on 13 Nov 2026 (#32): a phase writes its start and end as a month (`start: 2027-01`, `end: 2027-03`, the end month included). The date grid has month columns with a label per quarter, "Q1" to "Q4"; when the phases cross a year, the labels add the year ("Q1 2028"). An item under a phase is a plain text line (`items: ["Post the roles", "Interview"]`). How items are drawn is not designed yet.
- **D80. Timeline drawing.** The owner decided on 13 Nov 2026 (#32): the items of a phase are text lines under its pill, in the `label` role, muted; in a deck region the row fit counts the item lines. A phase name that does not fit inside its pill sits just after the pill, so the pill still marks the true start and end months. Where there is no room after the pill (a phase in the last months), the name sits just before it (the main session's reading of the answer, 13 Nov 2026); a name that fits on neither side fails the build. The deck fixture with the approved timeline slide's text is committed with the timeline slide layout (#37).
- **D81. Bar chart on a slide.** The owner decided on 14 Nov 2026 (#35): a bar chart block on a deck takes its own slide layout, as on the approved slide (takeaway and tiles on the left, the chart card on the right). A deck region of another layout does not shrink the block to fit it; such a chart fails the overflow check. The layout is built with the slide layouts (#37).
- **D82. Group separators in chart values.** The owner decided on 14 Nov 2026 (#36): a value in a bar chart or a ranked bar list may be written with commas as group separators ("14,900"). folio reads it as 14900 for the ranking and the bar length and prints it as written; folio still does no number formatting (D20).
- **D83. Nested arcs data.** The owner decided on 14 Nov 2026 (#33): an arc value is a percent of a full ring (86 draws 86 % of the ring; a value below 0 or over 100 fails, D17). An optional `unit` field prints right after each value, as the bar chart unit does (values stay as written, D20). One arc carries `takeaway: true` and takes the panel colour; none or two fail (D17).
- **D84. Four arcs and unit spacing.** The owner decided on 14 Nov 2026 (#33): with four arcs, the stroke and the gap shrink so the four rings fit the same circle; one to three arcs keep the DESIGN.md sizes (18/168 stroke, 24/168 apart). A unit that starts with a letter or a digit prints after the value with a space ("21 min", "50 2x"); a unit that starts with a symbol prints tight ("86%"). This holds for the nested arcs and the bar chart.
- **D85. Small arcs.** The owner decided on 15 Nov 2026 (#33): every arc is drawn at least 1.5 stroke widths long, so a very small value shows as a short arc, not a dot. The printed value stays exact. An arc never draws longer than the arc around it, so the drawing keeps the order that D83 checks (main-session reading, 15 Nov 2026, from the #33 review).
- **D86. PowerPoint edge band.** The owner decided on 15 Nov 2026 (#61): the text fit check predicts the PowerPoint line count with kerning, standard ligatures and no soft hyphen breaks, as PowerPoint 16.115 for Mac draws them. A line that fills the last 0.26 % of its box (about 2 pt of 800 pt) can wrap in PowerPoint and not in Chrome (4 of 249 measured boxes); the check accepts that band and adds no guard.
- **D87. Soft hyphens on slides.** The owner decided on 15 Nov 2026 (#61): on a slide a soft hyphen (U+00AD) is dropped from the text in Chrome and in PowerPoint, so neither breaks there and the line counts agree. Report and one-pager pages keep soft hyphens.
- **D88. Decision tree source and size.** The owner decided on 15 Nov 2026 (#34): the flow source sits in a YAML `flow: |` field of the fenced block (D16), as Mermaid flowchart lines. On a report or one-pager page the tree takes the column width but its node text never exceeds the heading role, so a small tree stays narrower than the column; in a slide region the tree fills the region.
- **D89. Decision tree column layout.** The owner decided on 15 Nov 2026 (#34): in Gulf, a question chain (each question has one outcome on Yes and continues on No, or the reverse) is placed by folio in the prototype grid: questions down the left, each outcome to the right, rows of equal height, columns 1.25 / 0.5 / 1, the down line 36 px from the node's left edge (DESIGN.md "Diagram rules"). Other trees keep Pele's places (D66).
- **D90. Decision tree on a slide.** The owner decided on 15 Nov 2026 (#34): in a slide region a decision tree keeps Pele's places, also when it is a question chain; the column layout of D89 is for report and one-pager pages.
- **D91. Chart axis font in PowerPoint.** The owner decided on 15 Nov 2026 (#45): when the style font is only embedded and not installed, PowerPoint 16.115 draws the category axis names of a native chart in Calibri; folio accepts this and documents it. Value labels and all slide text use the style font; with the font installed, the whole chart does (the chart-level text style names the theme body font).
- **D92. Sample sheet pages.** The owner decided on 15 Nov 2026 (#38): the A4 sample sheet breaks its pages by content length; there is no page break source form. Gulf gives three pages; another style with larger type may give four. `folio sample <style>` copies the shipped sample sources into `./<style>-sample/` in the working folder and builds them there (D59: outputs beside the source).
- **D93. Gulf sample sheet accepted.** The owner accepted the built Gulf sample sheet on 15 Nov 2026 (#39): `folio sample gulf` on main 8919ccd (three A4 pages: cover, text page with the decision tree, stats page with big number tiles, the ranked bar list and nested arcs; three slides: tile grid, chart with takeaway, timeline). The D71 gate passes and risk 6 closes. The differences from the prototype listed in the #39 close comment go to the follow-ups.
- **D94. Skill home.** The owner decided on 15 Nov 2026 (next tranche): the folio skill lives in `skill/` in this repository (`skill/SKILL.md` plus its reference files), and `~/.agents/skills/folio` is a link to that folder, as the owner's other skills install (D60).
- **D95. First reference files.** The owner decided on 15 Nov 2026: the first skill carries three reference files of D47: writing a deck from a document, asking for a new component or variant, and converting a press document. The brand kit and style generation reference files come with those features (D28 to D30, D32 to D35).
- **D96. Component chooser.** The owner decided on 15 Nov 2026: the skill points at `folio describe` for the component chooser and the slide layouts, and copies no table from it. This meets D50 and D61.
- **D97. Install check command.** The owner decided on 15 Nov 2026: the install check of D60 is a `folio doctor` command. It checks the folio command, Chrome and the fonts, and prints the fix for what is missing. The skill runs it as its first step.
- **D98. Unquoted chart numbers.** The owner decided on 15 Nov 2026: when an unquoted YAML number in a chart value would print differently from the source text (`3.50` read as 3.5, a number past the precision of a double), the build fails on that field and says to quote the value. Quoted values print as written (D82).
- **D99. Empty data file.** The owner decided on 15 Nov 2026: a data file that holds only `{}` is accepted, because a source that names a missing key already fails. The comment on `DataFileError` in `src/data-file.ts` is corrected to say so.
- **D100. Decision tree line types.** The owner decided on 15 Nov 2026 (stage 2 batch review, group B): a decision tree accepts only the line types folio draws. Any other Mermaid line (`<-->`, `--x`, `--o`, dotted `-.->`, thick `==>`) fails the build at its source line, and the error names the line types folio draws. Dotted or thick lines would need a new look and their own design ticket.
- **D101. Negative values in a bar chart.** The owner decided on 15 Nov 2026 (stage 2 batch review, group B): a bar chart draws negative values as bars on the other side of zero, on pages, slides and the native PowerPoint chart. Nested arcs and the ranked bar list keep refusing them. The look (zero line, value label place, colour) is decided with the owner in a design round before the build.
- **D102. Empty callout.** The owner decided on 16 Nov 2026 (#87): a callout with an empty body is a source error, in documents and decks. The build fails at the callout's source line with its own reason (for example "callout: the body is empty"), not on the text parity check.
- **D75. Picture sources.** The owner decided in the same round: a picture in a folio document comes from the owner or is made with the imagegen skill (adds to D58). The sample sheet holds none (D70).

### Added for the tables, kits and pictures tranche (16 Nov 2026)

The owner decided D103 to D128 in a grilling session on 16 Nov 2026. Items marked **(architect)** were put to him in the same session and he made no objection. #84 (negative bars, D101) is not part of this tranche.

Tables

- **D103. Data table source.** A Markdown pipe table is the **data table** component. folio turns on the GitHub table form only, not strikethrough, task lists or autolinks. This refines D16 for the data table: it is plain Markdown, not a fenced block. Table kinds with drawn marks (ticks, range bars, priority pills) stay fenced blocks when they come.
- **D104. Tables in this tranche.** Only the data table is built. The other tables of D45 (comparison with ticks, key terms, priority, evidence) come later.
- **D105. Cells and alignment.** **(architect)** The first row of the pipe table is the header row. A column alignment marker (`:---`, `:---:`, `---:`) sets the alignment of its column. A column with no marker whose body cells are all numbers aligns right. Digits have equal width (D27). A cell holds plain text, bold, italic and `:data[key]` (D20).
- **D106. Table fit.** On flow pages (report, summary, technical spec) a table breaks between rows, and the header row repeats at the top of each page. On fixed pages (one-pager, case study) and on slides, a table that does not fit fails the overflow check. A table wider than its column or region fails in every document type.
- **D107. No table title or source field.** A table has no title or source field of its own. A heading or a paragraph above it names it, and a plain line below it gives the source.
- **D108. Table on a slide.** A data table on a deck takes its own slide layout: a title and the table, as the bar chart has (D81). A table in a region of another layout fails at its source line, and the message names the table slide layout. In PowerPoint the table is a native table. **(architect)** The autofit check of the PowerPoint file skips table cells, because PowerPoint has no autofit there and grows the row instead; the text fit check still compares the line count of each cell.

Pictures

- **D109. Picture source.** A **picture** is written as a Markdown image: `![description](path)`. The path is relative to the source file. A missing file or an empty description fails the build at its source line (D58). Text in the image title (`![description](path "Caption")`) prints as the caption under the picture. The description is the alternative text in the tagged PDF and on the PowerPoint picture. **(architect)** A picture is a PNG or JPEG file.
- **D110. Picture places.** In this tranche a picture can go in a page column, in any slide region, and in three image slide layouts: image left, image right and full image (D45). Image cards come later.
- **D111. Picture fit.** On a page, a picture takes the column width and its height follows its proportions. In an image slide layout, the picture fills its area and is cropped from the centre. In any other slide region, the whole picture shows inside the region.
- **D112. Low resolution.** A picture with fewer than 150 pixels per inch at its printed size fails the build at its source line.

Brand kits

- **D113. GII kit shape.** The GII kit holds GII's colours, fonts, logos and voice. Its default style (D25) is a private GII style in the kit folder, made from the GII trial values (`~/.pi/artifacts/folio/gii-trial/style/`). The GII kit still works on any other style (D38). The trial's spacing, radius and label size live in the GII style, because a kit sets only colour, font and logo roles (D28).
- **D114. GII kit home.** The GII kit folder is `/Users/tothemoon/Dev/GII/folio-kit/`, outside every repository (D29, D36).
- **D115. Kit files.** **(architect)** A kit folder holds `kit.json` and an optional `voice.md`. `kit.json` names the kit and holds colour role values, type role values, font files, a light and a dark logo file (PNG or SVG), and the default style. A kit may set any colour role; a role that it leaves out keeps the style's value. Every build check, contrast included, runs on the result. Kit fonts take the font checks of D31. Tests use an invented kit in the repository; the GII kit is never committed.
- **D116. Kit type roles.** A kit sets the family and the weight of a type role. Size, line height and tracking stay with the style.
- **D117. Kit register and choice.** **(architect)** `folio kit add <name> <path>` writes a kit to a user-level register, and `folio kit list` prints each name with its path. The front matter `kit` takes a register name or a path. A kit that is not found or not valid fails the build at the front matter line. The style comes from `--style` first, then the front matter style, then the kit's default style.
- **D118. Voice file.** `voice.md` holds the copy rules for the agent and a banned list (for GII: the em dash). The build fails at the source line that holds a banned item. **(architect)** The check covers all printed text and the speaker notes, data values included.
- **D119. Logo places.** The kit logo appears on the page cover, in the page header or footer of every other page, and on the slide cover. The style sets its size and place; the GII design round decides them (D126). **(architect)** The dark logo goes on light grounds and the light logo on the panel colour.
- **D120. Kit sample.** `folio sample` takes a kit, and the owner approves a kit on that sample (D30). `folio sample` writes one contact image for the pages and one for the slides.
- **D121. Kit scope in this tranche.** In: the kit intake guide in the skill (D30, D95). Later: the Bayland kit (after the GII kit is approved), partners (D53), editions (D54), card shadow and dashed edge, a monospace type role, and the dark tone (D52).

GII trial gaps

- **D122. Deck fonts by family.** **(architect)** On a deck, a type role uses the PowerPoint heading font when its family is the title family, and the body font when its family is the body family. A third family still fails the build. So GII's heading role in Hanken Grotesk uses the body font. This refines the first-stage rule that display, title and heading share one family on a deck.
- **D123. PowerPoint weights.** PowerPoint has only regular and bold for a font. A type role with weight 600 or more is bold in every slide text, region text included; a weight of 500 or less is regular. A theme font change in PowerPoint still restyles every run (D41).
- **D124. Chart takeaway font.** **(architect)** A chart block (bar chart, ranked bar list) has a variant that sets its takeaway in the title role or in the heading role (D26). Gulf keeps the title role. No type role is added.
- **D125. Citation chip.** The GII citation chip is a variant of the endnote marker (D63). Agents still write `[^1]`. A style picks number or chip, and the number in the endnote list repeats the chip shape. The look comes from the GII design round.

Process

- **D126. Two design rounds.** The look work goes to two design rounds with the owner, before the build tickets that need it. Gulf round: the data table, the table slide layout, the picture frame and the three image slide layouts. GII round, after the Gulf round: logo places in Gulf and in the GII style, the citation chip, and the GII style's choices for tables and pictures.
- **D127. Follow-ups in this tranche.** A character that no style or kit font holds (for example an emoji) fails the font check at its source line and names the character. A font error gives folio's own reason, not a raw library message, and each font file is read once per build. Of the three test files that import the text parity check, the tile-grid test becomes a build test, and the two that check hand-edited PowerPoint files state the reason in their header (T1).
- **D128. Left for the catalogue tranche.** **(architect)** The PowerPoint hook per component and the named-block flags (with a required-body setting per component, from the #87 close note) wait for the catalogue tranche. The data table and the picture join the current PowerPoint dispatch. The nested arcs failure in a deck tile-grid card is not in this tranche.

### Added for #119 (16 Nov 2026)

- **D129. Flow diagram on a page.** A flow diagram on a page is limited by the page content height as well as the column width. Its node text shrinks down to the smallest type role. A diagram that still does not fit fails the build at its `flow` line. It is never split over pages.
  In a card, the diagram fits the room that the card's padding and its other blocks (a label, a heading, text) leave on one page, with the same smallest type role and the same failure.

### Added for #127 (18 Nov 2026)

- **D130. Numbers with a sign or a unit in a data table.** Owner decision, 18 Nov 2026 (#127; the owner named it D129, which #119 already holds). A data table cell that holds a number with a sign or a unit counts as a number for D105: `31%`, `+4.2`, `-21`, `$1,200`, `€3.5m`, `21 min`. The number is digits with optional comma groups and decimals (D82). A plus or minus sign and a currency sign (`$`, `€`, `£`, `¥`) may come before it. A percent sign, up to three letters set tight, or one lowercase word after a space may come after it: `21 min` and `5GB` count; `1 April` and `5 GB` do not, so dates stay text. A column of such cells aligns right unless a marker says otherwise, and its cells do not wrap, like plain numbers. Chart values (D82, D84) do not change.

## Testing Decisions

A good folio test builds a real source and asserts on what comes out. It does not assert on internal structure, class names or intermediate HTML.

- **T1. One main seam: the command.** Tests run the build on fixture sources and inspect the outputs: PDF page count and page size, embedded fonts, extracted text, bookmarks; PNG pages; PowerPoint package contents (theme, master, placeholders, native tables and charts, text per slide). The owner is asked to confirm this seam at approval.
- **T2. Checker seam.** Fixture sources with one fault each (unknown component, wrong field, raw HTML, missing data key, missing font) must fail with the right file, line and reason.
- **T3. Build checks on every build.** Schema; page size; fonts embedded; no clipped or overflowing content, measured per page after fonts load; no placeholder or empty values; contrast per role pair **(architect)** by the WCAG 2.x thresholds (4.5:1 for text, 3:1 for large text and for lines and marks that carry meaning; a mark that shows its value as text is exempt); greyscale separation for status and evidence colours; expected page count for fixed-page types; diagram text not under the style's smallest type role (D66). A chart with no takeaway fails the schema check (D69).
- **T4. PowerPoint checks.** Package validity; text per slide equals the HTML text per slide; text fit from font metrics; a render of the PowerPoint compared with the Chrome render. Opening the file in PowerPoint by hand stays on the release checklist, because a chart can pass validation and still fail in PowerPoint.
- **T5. Matrix.** Every component, every variant, in every designed style, is built and compared with a stored reference image. Generated styles are checked by their sample sheet and the build checks, not by stored images.
- **T6. Layer rule.** A repository check fails on a raw colour, font family or size inside a component.
- **T7. Agent review.** After the automatic checks the agent reads every page image. This is part of the skill workflow, not a test.
- **T8. Proof set.** The first release is done when these are rebuilt with folio and accepted by the owner: the InvestaX due-diligence report and two-page summary (with evidence labels); the GII Digital Asset Growth Fund deck as PDF and editable PowerPoint; a Bayland one-pager or factsheet with numbers from a data file; the LHX2 technical feasibility document as a technical spec; one case study.
- Prior art to reuse as ideas, not code: the overflow check after fonts load (LHX fit check, Bayland factsheet layout check), the PowerPoint text parity check and font embedding rules (GII deck tools), the look-at-every-page loop (branded-docs).
- Host rule: builds and tests run through `heavy -- <command>`.

## Out of Scope

- Editable Word output (designed for, built later).
- Hosting or deploying HTML decks.
- Working out numbers, derivation steps and source tracing. folio only reads values by key.
- The held-back catalogue items in D46.
- Page sizes other than A4 portrait and 16:9.
- Languages other than English, and right-to-left text.
- Automatic slides from a document.
- A compatibility layer for press documents.
- Animations and transitions in decks.
- How the PowerPoint file behaves in Keynote and Google Slides (D64).

## Further Notes

Risks, in order of weight:

1. **PowerPoint text fit.** PowerPoint wraps text differently from Chrome. D44 exists to test this first. Outcome (13 Nov 2026): the spike passes all three rules of D44; 0 of 27 text boxes differ between Chrome and PowerPoint 16.115. See `docs/powerpoint-spike-verdict.md`.
2. **PowerPoint library.** PptxGenJS has had no release since June 2025 and hard-codes the Office palette. pptx-ts fixes that but is 4 months old with one maintainer. Neither is tested on Bun. Outcome (13 Nov 2026): pptx-ts 5.0.0 runs on Bun and is the library to use; PptxGenJS was not needed and not tried. The one-maintainer risk stays.
3. **Size of the first release.** About 95 catalogue items, each with two renderers, in six styles, with two kits and five proof documents. This is a long path before first use. The owner chose it.
4. **Chrome gaps (D9).** The build step for running section titles, contents page numbers and footnotes is an untested idea. Outcome (13 Nov 2026): contents page numbers (#20) and running section titles (#21) are proved; each is checked against the final PDF and costs about 0.1 s per build. Page-bottom footnotes cannot be made reliable in Chrome 158, so D63 replaces them with endnotes.
5. **Generated styles may look alike** until enough variants exist. The three designed styles set the first variants.
6. **The look of diagrams and charts.** Added 13 Nov 2026. The owner judged the spike diagram: "the graphs are not looking good with just pele". D36, D37 and D39 say where diagrams and charts come from, not that their look is accepted. This needs the owner's decision before the diagram and chart tickets of the second stage are written. Outcome (13 Nov 2026): the owner decided D65 to D71. The risk stays open until he accepts the Gulf sample sheet (D71). Owner verdict on the Gulf sample deck in PowerPoint (#46, 15 Nov 2026): look accepted; theme colours and fonts changed and every slide followed; Edit Data on the chart and moving or retyping a timeline bar worked; his note: "editing on pele diagram not wrking" (filed as an issue). With the sample sheet accepted (D93), risk 6 is closed.

Not verified:

- How Google Slides and Keynote treat embedded fonts and converted shapes. Not needed any more: the owner took both out of scope (D64).
- Whether a PowerPoint render tool (LibreOffice) is installed on this Mac. It is needed for T4. Verified 13 Nov 2026: LibreOffice 26.2 is installed, and Microsoft PowerPoint can be driven by script for a real render.
- The visual quality of each Pele diagram type. All 22 probed types render in under 6 ms each; none was judged by eye. Not needed any more: folio draws every diagram (D66). Still not verified: how good Pele's placement is for each flow diagram type.
- No study measures which component syntax agents get wrong least. D16 rests on parser maturity and plain-Markdown readability.

Owner inputs needed during the build:

- The correct GII and Bayland values where past attempts disagree (asked during kit intake).
- The source for the case study in the proof set.
- Prototype-round verdicts for the two new designed styles.

Tool facts on this Mac (13 Nov 2026): bun 1.4.4, node 24.22.2, pandoc, Google Chrome, Chrome for Testing 157, pdfinfo, pdffonts, pdftoppm, magick. `agent-browser pdf` ignores the CSS page size; Chrome's own print honours it. A screen-width media query also fires in print, so screen rules use `@media screen`.
