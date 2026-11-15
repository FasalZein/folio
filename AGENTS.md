# folio

Markdown to designed documents and decks: a command-line pipeline and an agent skill. The specification is `docs/specs/folio.md`; every ticket names the decision IDs (D1, D2, ...) it depends on.

- Use the words in `GLOSSARY.md` as written. "Style", "brand kit", "variant", "tone" and "edition" each mean one thing here.
- Brand kits are private and live outside this repository (D29, D36). Do not commit a company's colours, fonts, logos or voice files here.
- Run builds and tests through `heavy -- <command>`.

## Commands

| Command | What it does |
| --- | --- |
| `heavy -- bun run verify` | Typecheck and the whole test set. Run before handoff. Needs nix: `tests/pptx-validation.test.ts` runs the Open XML validator (`tools/pptx-validator`) with a .NET SDK from a pinned nixpkgs revision; on a fresh machine the first run downloads the SDK and the NuGet packages. |
| `FOLIO_UPDATE_REFERENCE=1 heavy -- bun test <one test file>` | Writes or updates the stored reference images of that one test file. Never run it on the whole test set: it would rewrite every stored image. |
| `heavy -- bun scripts/crap.ts <file>...` | CRAP score of each function in the named files against the cleaner gate of 6; exit 1 when one is over. Slow: it runs the whole test set under Node coverage. Needs `uvx` and network access on its first run (pinned c8 and lizard). |
| `heavy --slots 2 -- bun run mutate <src file> [<test files>] [--force]` | StrykerJS mutation score of one source file (default test file `tests/<name>.test.ts`); results in `reports/`, which git ignores. Take a hardener gate score with `--force`: a saved result can be stale after an edit elsewhere in the mutated file or a change to `package.json`, `bun.lock`, `tsconfig.json`, `stryker.config.mjs` or `scripts/`. |
| `heavy -- bun src/cli.ts sample <style name or path>` | Builds the sample sheet of a style (D33, D71) from `samples/sheet.md` and `samples/deck.md` into `./<style>-sample/` in the working folder: a copy of each source with the style in its front matter, an output folder beside each (D59), and `contact.png` of every page. Every build check runs. |
| `bun src/cli.ts doctor` | The install check (D97): one line per check (the `folio` command on PATH, Chrome for the pinned Playwright, each shipped style's font files); exit 1 with a `folio:` fix line for each missing item. `cd <repo> && bun link` puts `folio` in `~/.bun/bin`. Tests run it with a made PATH (`tests/doctor.test.ts`), so the owner's PATH does not change their result. |
| `bunx playwright install --only-shell chromium` | One-time install of the Chrome build that the exact `playwright` version in `package.json` pins. Tests fail to launch Chrome without it. |

- When you change the `playwright` version: keep it exact (no `^`), then rerun the install command.
- `typescript` is the native Go `tsc`, pinned at `7.1.0-beta`: the owner asked for the 7.1 line (13 Nov 2026). When you bump it, stay on 7.1.
- Tests run `folio build` as a subprocess on sources in `tests/fixtures/` and inspect only the outputs (T1). Do not assert on HTML, class names or internal modules. A test calls a module directly only when no allowed input reaches the behaviour through the command, and its header comment says why (see `tests/offline.test.ts`).
- When a test searches a report PDF for a title: read only the body text between the page margins. The top margin repeats the section title on every page.
- The role list lives only in `src/roles.ts` (D27). Style files are `styles/<name>/style.json` plus their OFL font files; a source names its style in front matter, and `folio build --style <name or path>` overrides it. There is no default style. Adding a role means a value in every style file, test fixtures included. A style file also names one variant per component under `variants` (D26): when a component gains a second variant, add its entry to every style file.
- When adding a component: write one file in `src/components/` with `defineComponent` and add it to `src/components/index.ts`. All of its styling goes in its `renderers.html.css`, one CSS block per declared variant, and names roles only (D14).
- When you add a `page.evaluate`, `$eval` or `$$eval` function in `src/`: wrap it in `// Stryker disable` / `// Stryker restore` with the reason, or every test that reaches it fails in a mutation run with `stryMutAct_9fa48 is not defined`.
- Chrome writes the PDF bookmark of a wrapped heading from its printed lines and drops the spaces at the breaks; `white-space: break-spaces` on the heading keeps them (see the cover title in `src/components/cover.ts`).
- When you open a Chrome page in the build: load it through `loadDocument` or `blockRequests` in `src/offline-page.ts`. A build loads nothing from the network or from files.
- A named block is closed only by its own closing line; the directive parser does not fail on a missing one, so the check reads the source text. A block that holds named blocks opens and closes with one colon more than they have.
- An inline component is a text directive (`:label[...]`, `:mark[...]`; D77), defined with `defineComponent` like the others. The layer rule check (`bun run check:layer`) reads every string in every `src/**/*.ts` file as CSS, so example text that holds a CSS colour name (such as `mark`) is a false hit: write the name through a constant.
- Checks that need more than one block (a card's span against its grid, one panel card per grid) run after the schema check, in the build and in the deck reader; `src/components/grid.ts` holds them.
- On a deck every type role is its print value times the style's `slide-type-scale` (D73). `rem` on a deck stays the print body size, so spacing steps, radius and line weight do not scale.
- In an `@page` rule Chrome reads a role variable for `background` but not for `size` or `margin`; those two are written in as values. The paper fills the page through the `@page` background.
- When a test must read a colour from a page image: `decodePng` in `tests/reference-image.ts` reads a PNG with no package.
- When a component has a look to protect (T5): call `expectReferenceImages("<folder>/<fixture>", "<name>")` from `tests/reference-image.ts`. It compares each built page with `tests/reference/<name>-page-<n>.png`, pixel by pixel, with no tolerance. A normal run never writes a stored image.
- A deck build also writes a .pptx (`src/deck-pptx.ts` through the writer interface in `src/deck-writer.ts`, split by slide kind (#79): `src/deck-pptx-chart.ts`, `src/deck-pptx-tiles.ts` and `src/deck-pptx-diagrams.ts`, over the shared steps in `src/deck-pptx-text.ts` (runs, plain text and its notice) and `src/deck-pptx-type.ts` (geometry, the colour slot of each role `ROLE_COLOUR`, type roles, the line width and the line wrap `wrappedLineCount` of `src/text-fit.ts`), with the title's label in `src/deck-pptx-label.ts`; pptx-ts sits behind `src/pptx-ts-writer.ts`; `src/text-fit.ts` predicts PowerPoint's line count from the font file with opentype.js: GPOS kerning and the standard ligatures, as PowerPoint 16.115 draws them (#61), because the writer makes every run kerned (`KERN_FROM_PT`)). PowerPoint breaks a line at a soft hyphen and draws a hyphen there, so `parseDeck` drops every U+00AD from a deck source (D87); report and one-pager pages keep them. The bar chart of a chart slide is a native chart (#45): `src/pptx-ts-writer.ts` sets its value axis maximum and plot area so the longest value label fits right of the top bar (PowerPoint's own maximum put it over the bar). D91: with the style font only embedded, PowerPoint 16.115 draws the chart's category axis names in Calibri; the owner accepts this. The timeline and the decision tree (#44, D66) are each one group of native shapes written from the diagram data, placed by `src/diagram-boxes.ts` from the HTML drawing's rules; a timeline name wider than its bar is a text box beside the bar, because LibreOffice does not draw a shape's text outside the shape. pptx-ts reads a text margin list as top, right, bottom, left. pptx-ts puts every layout placeholder a slide does not fill on the slide, empty, after all other shapes; a region that native shapes fill (a diagram, the tiles) is named in `filledRegions`, so the writer drops its placeholder, or it would lie over the shapes and take their clicks in PowerPoint (#63). pptx-ts warns on stderr when a slide uses a shape name twice, group children included; a diagram names its shapes within itself, so on a slide with two or more diagrams each group and its shapes take the diagram's place number (#74). A block it cannot write natively yet becomes plain text, with one notice per block on stderr: a test that builds a deck allows those notice lines (`expectOnlyPlainTextNotices` in `tests/deck.test.ts`) and no other.
- When you add a printed field or a variant to a component: update its PowerPoint plain-text copy to print the same fields in the same order, or the text parity check fails. A component gives its copy through the `plainText` hook in its definition (`src/components/definition.ts`); only the stat row keeps its copy in `src/deck-pptx-text.ts` (`statRowLines`), because it depends on the style's variant.
- When you change the `SHIPPED_STYLES` line in `src/style.ts` or the `SAMPLES` line in `src/sample.ts`: update its pair in `STAND_INS` in `scripts/crap.ts`, or the CRAP script stops with an error. When a `src/` file adds `import.meta.dir`, add a pair for it there too.
- When you change the .NET SDK or a NuGet package of `tools/pptx-validator`: the nixpkgs revision is set once, `dotnetSdk` in `tests/pptx-validation.ts`; the NuGet restore is locked, so regenerate `tools/pptx-validator/packages.lock.json`. The validator exits 3 for errors found, because nix and a failed .NET build exit 1.
- pptx-ts 5.0.0 is the only package installed past the 7-day age gate (owner approval). Keep it pinned exactly.
- When you write shapes or charts through `src/pptx-ts-writer.ts`: pptx-ts 5.0.0 writes `kern="0"` beside letter spacing unless kerning is set; takes `tx2`, not `dk2`, as a chart colour; writes `<a:solidFill>` inside text runs, so a filled-shape test reads only `<p:spPr>`; and warns on stderr for a text inset of 1 inch or more and for a duplicate objectName.
- Pele 1.13.0 has no public layout API: `src/flow-placement.ts` reads the places from its SVG.
- When you drive PowerPoint on this Mac: it is sandboxed and cannot open a new file under `~/.pi/artifacts`, so copy the file to `~/Library/Containers/com.microsoft.Powerpoint/Data/tmp/` first. The agent shell has Screen Recording but no Accessibility permission: `screencapture -l <window id>` works, System Events clicks do not. Capture only the PowerPoint window; a full-screen capture can record the owner's private apps.
- `spike/pptx/` is the PowerPoint spike (D44), a proof and not the product: it has its own `package.json`, and its commands and findings are in `spike/pptx/NOTE.md`. The pipeline does not import from it.
- Chrome writes variable fonts (such as Gulf's Hanken Grotesk) into the PDF as Type3 fonts with `/FontName`, and static fonts as TrueType with `/BaseFont`. A font check must read both.
- Workers on this repository run on Opus: `anthropic/claude-opus-5-5` or `cpa/claude-opus-5-5`. The owner asked for this.
- Before you write or edit a skill file here, read the `writing-for-agents` skill and follow it (D61).

## Agent skills

### Issue tracker

GitHub Issues on `FasalZein/folio` through `gh`. See `docs/agents/issue-tracker.md`.

### Domain docs

Single context. See `docs/agents/domain.md`.
