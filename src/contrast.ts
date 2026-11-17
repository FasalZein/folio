import type { Page } from "playwright";
import { measureInChrome } from "./chrome-measure";
import { COMPONENT_ATTRIBUTE, SOURCE_LINE_ATTRIBUTE } from "./source-marks";
import { ROLE_NAMES, ROLES, type RoleName } from "./roles";
import type { Style } from "./style";

// T3: contrast per role pair, by the WCAG 2.x thresholds: 4.5:1 for text,
// 3:1 for large text and for lines and marks that carry meaning. The build
// measures the colours that the printed page shows (measureShownColours, in
// the Chrome page that printed the PDF), and the contrast build check
// (contrastProblems) names each pair under its threshold by its colour roles.
//
// What is measured:
// - Text: every text node that shows, in its computed colour, on what is
//   painted behind it: at three points across each line box of the text,
//   the backgrounds of the boxes under that point (elementsFromPoint), laid
//   over the paper that the @page rule prints. So a box placed outside its
//   parent is tested on what lies under it, and a positioned sibling that
//   draws a panel behind text counts.
// - Marks: an element that a component marks with CONTRAST_MARK_ATTRIBUTE,
//   whose value names the CSS colour property that draws the mark (such as
//   border-left-color). A mark is held to 3:1 against both colours next to
//   it: the colour behind the element and the element's own background. A
//   component marks only lines and marks whose meaning shows in colour alone:
//   a mark that shows its value as text is exempt (T3), so it is not marked.
// Not measured (limits of this first version):
// - text in the page margin boxes (running header, footer, page number):
//   Chrome draws them only in print, outside the page's DOM;
// - pseudo-element text (::before, ::after content): it has no text node;
// - element opacity and filters: text at opacity 0.4 is tested at its full
//   colour, so a faded pair can pass;
// - SVG fills, background images and gradients: only background-color counts;
// - text that a box in front of it hides is still tested on what lies behind it.
// No component on main uses any of these for text today.

/** The attribute that marks a line or mark that carries meaning; its value names the CSS colour property that draws it. */
export const CONTRAST_MARK_ATTRIBUTE = "data-contrast-mark";

/**
 * One colour pair that the printed page shows, as Chrome computes it. Each
 * colour is a computed CSS colour (rgb() or rgba()); a background list runs
 * from the nearest element outward, and the paper lies under the last one.
 */
export type ShownColours = {
  kind: "text" | "mark";
  foreground: string;
  behind: readonly string[];
  /** A mark only: the backgrounds from the marked element itself outward. */
  inside?: readonly string[];
  sizePx: number;
  weight: number;
  /** The source line and the component of the nearest element that has them. */
  line: number | undefined;
  component: string | undefined;
};

type Rgba = { r: number; g: number; b: number; a: number };

/** WCAG 2.x thresholds (T3). */
export const SMALL_TEXT_MIN = 4.5;
export const LARGE_TEXT_MIN = 3;
export const MARK_MIN = 3;

// WCAG 2.x large text: at least 18pt, or at least 14pt when bold (700 and over).
const LARGE_PT = 18;
const LARGE_BOLD_PT = 14;
const BOLD_WEIGHT = 700;
const PT_PER_PX = 72 / 96;

const RGB = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/;

function parseColour(css: string): Rgba {
  const m = RGB.exec(css);
  // Every colour role is a hex colour and the CSS names roles only (D14), so Chrome computes rgb() or rgba().
  if (m === null) throw new Error(`contrast check: cannot read the computed colour "${css}"`);
  const alpha = m[4] === undefined ? 1 : m[4].endsWith("%") ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]);
  return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: alpha };
}

const hexToRgba = (hex: string): Rgba => ({ r: parseInt(hex.slice(1, 3), 16), g: parseInt(hex.slice(3, 5), 16), b: parseInt(hex.slice(5, 7), 16), a: 1 });

/** Lays a colour over an opaque one. */
const over = (top: Rgba, under: Rgba): Rgba => ({
  r: top.r * top.a + under.r * (1 - top.a),
  g: top.g * top.a + under.g * (1 - top.a),
  b: top.b * top.a + under.b * (1 - top.a),
  a: 1,
});

/** The opaque colour of a list of backgrounds (nearest first) laid over the paper. */
const backgroundOf = (layers: readonly string[], paper: Rgba): Rgba => layers.reduceRight((under, layer) => over(parseColour(layer), under), paper);

/** WCAG 2.x relative luminance of an opaque sRGB colour. */
function luminance({ r, g, b }: Rgba): number {
  const linear = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** WCAG 2.x contrast ratio of two opaque colours, from 1 to 21. */
function ratio(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** The contrast ratio of two hex colours, such as two colour role values of a style. */
export function contrastRatio(hexA: string, hexB: string): number {
  return ratio(hexToRgba(hexA), hexToRgba(hexB));
}

/** WCAG 2.x large text: 18pt and over, or 14pt and over when bold. */
export function isLargeText(sizePx: number, weight: number): boolean {
  const pt = sizePx * PT_PER_PX;
  return pt >= LARGE_PT || (pt >= LARGE_BOLD_PT && weight >= BOLD_WEIGHT);
}

const toHex = ({ r, g, b }: Rgba) => `#${[r, g, b].map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;

const COLOUR_ROLES = ROLE_NAMES.filter((role) => ROLES[role] === "colour");

/**
 * A colour by its role names: "muted (#59646a)". Two roles can share a value
 * (Gulf's card and panel-ink are both white): all of them are named, in role
 * list order. A colour that no role has (a blend of a colour with alpha)
 * is named by its value alone.
 */
function roleLabel(colour: Rgba, style: Style): string {
  const hex = toHex(colour);
  const roles = COLOUR_ROLES.filter((role: RoleName) => String(style.roles[role]).toLowerCase() === hex);
  if (roles.length === 0) return `${hex} (no colour role)`;
  // D115: a colour the kit set names the kit, so its owner knows where to fix it.
  const kit = style.kit;
  const fromKit = kit !== undefined && roles.some((role) => kit.roles.has(role)) ? ` from kit "${kit.name}"` : "";
  return `${roles.join(" or ")} (${hex})${fromKit}`;
}

/** Where a shown colour is, as the end of a problem line: " (at line 4, component "card")", or nothing. */
function placeSuffix(s: ShownColours): string {
  const parts = [s.line === undefined ? undefined : `line ${s.line}`, s.component === undefined ? undefined : `component "${s.component}"`].filter(Boolean);
  return parts.length === 0 ? "" : ` (at ${parts.join(", ")})`;
}

/** The threshold that a shown colour must meet, and the words for what it is. */
function thresholdOf(s: ShownColours): { min: number; what: string; large: boolean } {
  if (s.kind === "mark") return { min: MARK_MIN, what: "lines and marks that carry meaning", large: false };
  return isLargeText(s.sizePx, s.weight) ? { min: LARGE_TEXT_MIN, what: "large text", large: true } : { min: SMALL_TEXT_MIN, what: "small text", large: false };
}

/** The lowest contrast of a foreground over each background a shown colour lies on: behind it, and inside a mark. */
function worstPair(s: ShownColours, fg: Rgba, paper: Rgba): { front: Rgba; bg: Rgba; value: number } {
  const layerLists = s.inside === undefined ? [s.behind] : [s.behind, s.inside];
  const pairs = layerLists.map((layers) => {
    const bg = backgroundOf(layers, paper);
    const front = over(fg, bg);
    return { front, bg, value: ratio(front, bg) };
  });
  return pairs.reduce((a, b) => (b.value < a.value ? b : a));
}

/**
 * The contrast problems of the colours a page shows: one line per distinct
 * pair under its threshold, at the first place that shows it.
 */
export function contrastProblems(shown: readonly ShownColours[], style: Style): string[] {
  const paper = hexToRgba(String(style.roles.paper));
  const problems = new Map<string, string>();
  for (const s of shown) {
    const fg = parseColour(s.foreground);
    // Text in a fully transparent colour does not show.
    if (fg.a === 0) continue;
    const worst = worstPair(s, fg, paper);
    const { min, what, large } = thresholdOf(s);
    if (worst.value >= min) continue;
    const key = [s.kind, large, toHex(worst.front), toHex(worst.bg)].join(" ");
    if (problems.has(key)) continue;
    problems.set(key, `${s.kind} in ${roleLabel(worst.front, style)} on ${roleLabel(worst.bg, style)} is ${worst.value.toFixed(2)}:1, under ${min}:1 for ${what}${placeSuffix(s)}`);
  }
  return [...problems.values()];
}

// The parts of the page's DOM that the measuring code below uses. The project
// compiles without the DOM library, and this code runs in Chrome.
type Box = { top: number; bottom: number; left: number; right: number; width: number; height: number };
/**
 * A function that reads a box. A named type, not `() => Box` in a parameter
 * list: lizard 1.24.1 (scripts/crap.ts) ends the enclosing function there and
 * counts the rest of the Chrome code of measureShownColours as Node code.
 */
type ReadBox = () => Box;
type DomNode = { nodeType: number; textContent: string | null };
type DomElement = DomNode & {
  childNodes: Iterable<DomNode>;
  parentElement: DomElement | null;
  getAttribute(name: string): string | null;
  closest(selector: string): DomElement | null;
  querySelectorAll(selector: string): Iterable<DomElement>;
  getBoundingClientRect(): Box;
};
type Computed = { color: string; backgroundColor: string; fontSize: string; fontWeight: string; visibility: string; getPropertyValue(name: string): string };
type BrowserGlobals = {
  document: {
    body: DomElement;
    createRange(): { selectNodeContents(node: DomNode): void; getClientRects(): Iterable<Box> };
    elementsFromPoint(x: number, y: number): DomElement[];
  };
  getComputedStyle(el: DomElement): Computed;
  innerWidth: number;
  innerHeight: number;
  scrollBy(x: number, y: number): void;
};

/**
 * The text and mark colours that a loaded page shows in print, one entry per
 * distinct pair. Call it after printing: it switches the page to print media
 * and lays the page out at contentWidth (a CSS length), the width that print
 * uses, so that boxes sit where the PDF has them.
 */
export async function measureShownColours(page: Page, contentWidth: string): Promise<ShownColours[]> {
  await page.emulateMedia({ media: "print" });
  // As src/fixed-pages.ts measureLayout: a scrollbar would take width from the layout.
  await page.addStyleTag({ content: `html { width: ${contentWidth}; scrollbar-width: none; }` });
  // Stryker disable all: this function runs in Chrome, which lacks Stryker's mutant switch.
  return measureInChrome(
    page,
    (kit, { markAttribute, lineAttribute, componentAttribute }) => {
      const win = globalThis as unknown as BrowserGlobals;
      const { document, getComputedStyle } = win;
      // Points this far inside a box's edges, so that a hit test lands inside it.
      const INSET_PX = 1;
      const chain = (from: DomElement | null) => {
        const layers: string[] = [];
        for (let el = from; el !== null; el = el.parentElement) layers.push(getComputedStyle(el).backgroundColor);
        return layers;
      };
      // Hit testing reads only the viewport: scroll the box into it first.
      const inView = (box: ReadBox) => {
        const b = box();
        if (b.top < 0 || b.bottom > win.innerHeight) win.scrollBy(0, b.top + b.height / 2 - win.innerHeight / 2);
        return box();
      };
      // What is painted behind a point of target: the backgrounds of target
      // and of every box under it there, nearest first (elementsFromPoint
      // lists the boxes at a point from the top of the paint order down).
      // A box drawn by another element (a positioned sibling) counts; an
      // ancestor whose box is not under the point does not. When target is
      // not hit at the point (it lets hit tests through), its ancestors are
      // used.
      const paintedBehind = (target: DomElement, x: number, y: number) => {
        const stack = document.elementsFromPoint(Math.min(Math.max(x, 0), win.innerWidth - 1), Math.min(Math.max(y, 0), win.innerHeight - 1));
        const at = stack.indexOf(target);
        return at < 0 ? chain(target) : stack.slice(at).map((el) => getComputedStyle(el).backgroundColor);
      };
      // Three points across the middle of a box: text that crosses from one
      // background to another is tested on each.
      const pointsOf = (b: Box) => {
        const y = b.top + b.height / 2;
        return [b.left + INSET_PX, b.left + b.width / 2, b.right - INSET_PX].map((x) => ({ x, y }));
      };
      const placeOf = (el: DomElement) => {
        return {
          line: kit.sourceLine(el.closest(`[${lineAttribute}]`)),
          component: el.closest(`[${componentAttribute}]`)?.getAttribute(componentAttribute) ?? undefined,
        };
      };
      const found = new Map<string, unknown>();
      const add = (entry: { kind: string; foreground: string; behind: string[]; inside?: string[]; sizePx: number; weight: number }, el: DomElement) => {
        const key = JSON.stringify(entry);
        if (!found.has(key)) found.set(key, { ...entry, ...placeOf(el) });
      };
      const range = document.createRange();
      const textBoxes = (node: DomNode) => {
        range.selectNodeContents(node);
        return [...range.getClientRects()].filter((rect) => rect.width > 0);
      };
      for (const el of [document.body, ...document.body.querySelectorAll("*")]) {
        const style = getComputedStyle(el);
        if (style.visibility !== "visible") continue;
        const sizePx = parseFloat(style.fontSize);
        const weight = Number(style.fontWeight);
        for (const node of el.childNodes) {
          if (node.nodeType !== kit.TEXT_NODE || (node.textContent ?? "").trim() === "") continue;
          const count = textBoxes(node).length;
          for (let i = 0; i < count; i++) {
            const box = inView(() => textBoxes(node)[i]!);
            for (const { x, y } of pointsOf(box)) add({ kind: "text", foreground: style.color, behind: paintedBehind(el, x, y), sizePx, weight }, el);
          }
        }
        const mark = el.getAttribute(markAttribute);
        if (mark !== null) {
          const box = inView(() => el.getBoundingClientRect());
          const inside = paintedBehind(el, box.left + box.width / 2, box.top + box.height / 2);
          // The element's own background, then what lies outside it.
          add({ kind: "mark", foreground: style.getPropertyValue(mark), behind: inside.slice(1), inside, sizePx, weight }, el);
        }
      }
      return [...found.values()] as ShownColours[];
    },
    { markAttribute: CONTRAST_MARK_ATTRIBUTE, lineAttribute: SOURCE_LINE_ATTRIBUTE, componentAttribute: COMPONENT_ATTRIBUTE },
  );
  // Stryker restore all
}
