# folio

Markdown to designed documents and decks: a command-line pipeline and an agent skill. The specification is `docs/specs/folio.md`; every ticket names the decision IDs (D1, D2, ...) it depends on.

- Use the words in `GLOSSARY.md` as written. "Style", "brand kit", "variant", "tone" and "edition" each mean one thing here.
- Brand kits are private and live outside this repository (D29, D36). Do not commit a company's colours, fonts, logos or voice files here.
- Run builds and tests through `heavy -- <command>`.
- Workers on this repository run on Opus: `anthropic/claude-opus-5-5`. The owner asked for this.
- Before you write or edit a skill file here, read the `writing-for-agents` skill and follow it (D61).

## Agent skills

### Issue tracker

GitHub Issues on `FasalZein/folio` through `gh`. See `docs/agents/issue-tracker.md`.

### Domain docs

Single context. See `docs/agents/domain.md`.
