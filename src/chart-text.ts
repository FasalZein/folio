import type { Element, ElementContent } from "hast";
import type { FieldProblem } from "./components/definition";
import { mark, MARK_CLASS } from "./components/mark";
import type { TypeRoleName } from "./roles";

// The text rules that every chart and value diagram shares, with no chart
// library: the takeaway and its marks (D69, D77), a value with its unit
// (D84), and the attribute on a chart's root. The bar chart (src/chart.ts,
// drawn by ECharts), the ranked bar list and the nested arcs (drawn by folio)
// and the PowerPoint writer read them from here, so a change is one edit.

/**
 * D124: the variants of a chart block (bar chart, ranked bar list) set its
 * takeaway in the title role or in the heading role; the style picks one.
 */
export const TAKEAWAY_VARIANTS = ["title-takeaway", "heading-takeaway"] as const;
export type TakeawayVariant = (typeof TAKEAWAY_VARIANTS)[number];
const TAKEAWAY_ROLE: Readonly<Record<TakeawayVariant, TypeRoleName>> = { "title-takeaway": "title", "heading-takeaway": "heading" };

/** One CSS entry per takeaway variant: the component's CSS with its takeaway in that variant's role. */
export function takeawayVariantCss(css: (role: TypeRoleName) => string): Record<TakeawayVariant, string> {
  return { "title-takeaway": css(TAKEAWAY_ROLE["title-takeaway"]), "heading-takeaway": css(TAKEAWAY_ROLE["heading-takeaway"]) };
}

/** The type role of a style's takeaway variant (the PowerPoint chart slide). loadStyle chose an allowed variant. */
export function takeawayRole(variant: string | undefined): TypeRoleName {
  const found = TAKEAWAY_VARIANTS.find((name) => name === variant);
  if (found === undefined) throw new Error(`no takeaway variant ${String(variant)}`);
  return TAKEAWAY_ROLE[found];
}

/** The type of a takeaway in a role, as CSS declarations. */
export const takeawayType = (role: TypeRoleName): string =>
  `font-family: var(--${role}-family); font-size: var(--${role}-size); font-weight: var(--${role}-weight); line-height: var(--${role}-line-height); letter-spacing: var(--${role}-tracking);`;

/** Marks the root element of every drawn chart. */
export const CHART_ATTRIBUTE = "data-chart";

/**
 * D77, D78: the takeaway may mark words, `:mark[words]`; a chart draws them
 * as the title's grey part (the mark component's styling). Only the takeaway
 * reads marks: each chart fails one in any other field, and an unclosed one
 * anywhere (takeawayMarkProblems). The words cannot hold a "]", as in a title,
 * nor another mark's opening: in "a :mark[b :mark[c]" only ":mark[c]" is a
 * mark, so the first one is unclosed.
 */
export const MARK = new RegExp(`:${mark.name}\\[((?:(?!:${mark.name}\\[)[^\\]])*)\\]`, "g");

/** The opening of a mark, closed or not. */
const MARK_OPENING = `:${mark.name}[`;

/** The takeaway in parts, each plain or marked, in order. */
function takeawayParts(takeaway: string): { text: string; marked: boolean }[] {
  const parts: { text: string; marked: boolean }[] = [];
  let from = 0;
  for (const match of takeaway.matchAll(MARK)) {
    if (match.index > from) parts.push({ text: takeaway.slice(from, match.index), marked: false });
    parts.push({ text: match[1]!, marked: true });
    from = match.index + match[0].length;
  }
  if (from < takeaway.length) parts.push({ text: takeaway.slice(from), marked: false });
  return parts;
}

/** The takeaway as it prints: each mark's words in place. */
export const takeawayText = (takeaway: string): string => takeaway.replace(MARK, "$1");

/** The takeaway as a paragraph of the given class: plain words as text, marked words in the mark component's span. */
export function takeawayElement(className: string, takeaway: string): Element {
  const children = takeawayParts(takeaway).map(({ text, marked }): ElementContent => {
    const words: ElementContent = { type: "text", value: text };
    return marked ? { type: "element", tagName: "span", properties: { className: [MARK_CLASS] }, children: [words] } : words;
  });
  return { type: "element", tagName: "p", properties: { className: [className] }, children };
}

/**
 * D77: a mark belongs in the takeaway only, closed by "]". A takeaway with an
 * unclosed mark fails, as its raw text would print. Each other field text that
 * holds a mark, closed or not, fails. `drawnAs` says what the mark draws in
 * this chart's takeaway.
 */
export function takeawayMarkProblems(takeaway: string, texts: readonly { path: FieldProblem["path"]; text: string | undefined }[], drawnAs: string): FieldProblem[] {
  const unclosed: FieldProblem[] = takeaway.replace(MARK, "").includes(MARK_OPENING) ? [{ path: ["takeaway"], reason: `"${MARK_OPENING}" has no closing "]"; end the marked words with "]"` }] : [];
  const elsewhere = texts
    .filter(({ text }) => text !== undefined && text.includes(MARK_OPENING))
    .map(({ path }) => ({ path, reason: `a :${mark.name} is allowed only in the takeaway, where it ${drawnAs}; write these words without it` }));
  return [...unclosed, ...elsewhere];
}

/**
 * D84: a value as written, then its unit. A unit that starts with a letter
 * or a digit follows a space ("21 min", "21 2x": tight, a digit would join
 * the value into another number); one that starts with a symbol follows
 * tight ("86%"). The bar chart and the nested arcs print their values with it.
 */
export function withUnit(written: string, unit: string | undefined): string {
  if (unit === undefined) return written;
  return /^[\p{L}\p{N}]/u.test(unit) ? `${written} ${unit}` : `${written}${unit}`;
}
