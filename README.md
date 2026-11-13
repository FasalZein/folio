# folio

folio turns Markdown into designed documents and decks. An agent writes the source with checked components. The source names a style (a look) and a brand kit (one company's colours, fonts, logo and voice). folio builds A4 PDF documents, 16:9 deck PDFs, one self-contained HTML file, page images, and editable PowerPoint.

Status: specification approved on 13 Nov 2026. No code yet.

| Read | For |
|---|---|
| [docs/specs/folio.md](docs/specs/folio.md) | The specification: problem, decisions D1 to D62, tests, risks |
| [GLOSSARY.md](GLOSSARY.md) | The project's words |
| [docs/adr/](docs/adr/) | Decision records: styles are data only, two renderers per component, Markdown only, TypeScript on Bun with Chrome |
| [docs/agents/](docs/agents/) | Where issues and domain docs live |

folio replaces press-cli and the branded-docs skill. Both retire when the proof set in the specification passes.
