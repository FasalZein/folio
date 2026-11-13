# Gulf

Gulf is the first style (D32): Hanken Grotesk, teal panels, sand cards, grey paper ground, one dark highlight card. `style.json` holds a value for every role in `src/roles.ts` (D26, D27).

## Where the values come from

- Colour, type, radius and spacing roles: the Gulf tokens of the round 3 design prototype. Type sizes are in rem against the print base size (body 9.5pt).
- `paper` is `#f3f4f5`, the grey ground of the "Paper" look. The owner set this value on 13 Nov 2026.
- `status-*` reuse the evidence colours (positive = verified, caution = inferred, negative = contradicted, neutral = unknown). The prototype gives no status colours.
- `grid-columns` (12) and `grid-gutter` (the space-5 step) are not in the prototype.
- Page margins: 14mm top and sides, 16mm bottom.

## Fonts

`fonts/` holds Hanken Grotesk under the SIL Open Font License 1.1 (`fonts/OFL.txt`), unchanged from the Google Fonts repository: github.com/google/fonts, `ofl/hankengrotesk`, commit `3e5667764ccfea32ce0c3d58a3a4756de890adc1`.
