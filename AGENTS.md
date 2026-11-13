# folio

Markdown to designed documents and decks: a command-line pipeline and an agent skill. The specification is `docs/specs/folio.md`; every ticket names the decision IDs (D1, D2, ...) it depends on.

- Use the words in `GLOSSARY.md` as written. "Style", "brand kit", "variant", "tone" and "edition" each mean one thing here.
- Brand kits are private and live outside this repository (D29, D36). Do not commit a company's colours, fonts, logos or voice files here.
- Run builds and tests through `heavy -- <command>`.

## Commands

| Command | What it does |
| --- | --- |
| `heavy -- bun run verify` | Typecheck and the whole test set. Run before handoff. |
| `bunx playwright install --only-shell chromium` | One-time install of the Chrome build that the exact `playwright` version in `package.json` pins. Tests fail to launch Chrome without it. |

- When you change the `playwright` version: keep it exact (no `^`), then rerun the install command.
- Tests run `folio build` as a subprocess on sources in `tests/fixtures/` and inspect only the outputs (T1). Do not assert on HTML, class names or internal modules.
- Workers on this repository run on Opus: `anthropic/claude-opus-5-5`. The owner asked for this.
- Before you write or edit a skill file here, read the `writing-for-agents` skill and follow it (D61).

## Agent skills

### Issue tracker

GitHub Issues on `FasalZein/folio` through `gh`. See `docs/agents/issue-tracker.md`.

### Domain docs

Single context. See `docs/agents/domain.md`.
