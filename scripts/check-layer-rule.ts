// D14, T6: the layer rule check. Components name roles only, never a raw
// colour, font family or size. Run: bun scripts/check-layer-rule.ts <path>...
// Each path is a TypeScript file or a folder (every .ts file in it, at any
// depth). `bun run check:layer` passes the whole src folder, so a new styling
// file anywhere in it is checked with no list to edit. Exit 0: no hits. Exit 1: one "file:line: ..." line per hit, on stderr.
// Exit 2: a path that does not exist, or no path.
//
// What is scanned: the text of every string and template literal in the file,
// read as CSS declarations ("property: value"). Comments in the code and in the
// CSS are skipped. The code of an interpolation ${...} counts as no value: the
// raw values it brings in come from the style (src/render.ts writes the role
// variables and font faces this way). A string or template literal inside the
// interpolation is read in its place, so ${"#fff"} is a hit. In that copy, the
// CSS punctuation ; { } @ of a quoted string counts as code too (#73): a string
// such as "x;" does not end the declaration around it or start an at-rule. A
// nested template literal is CSS, so its punctuation is kept.
// The prelude of an at-rule (@media (max-width: 600px) {) is checked for raw
// colours and sizes too.
//
// A hit is, in a declaration value:
// - Raw colour: a hex colour (#rgb to #rrggbbaa), a colour function (rgb(),
//   rgba(), hsl(), hsla(), hwb(), lab(), lch(), oklab(), oklch(), color(),
//   color-mix(), light-dark(), device-cmyk()), a named colour (red,
//   rebeccapurple, ...) or a system colour (Canvas, LinkText, ...).
// - Font family: any value of font-family or font other than var(--...) and
//   the global keywords. Generic families (serif, monospace) are hits too.
// - Raw size: a non-zero number with a CSS length unit (px, pt, mm, rem, em,
//   vw, ...), or a font-size keyword (small, larger, ...) in font-size.
// Allowed: var(--role) (D27), 0 with or without a unit, unitless numbers
// (line-height, font-weight), percentages, the keywords transparent and
// currentColor, the global keywords (inherit, initial, unset, revert,
// revert-layer), and every other keyword (solid, avoid, left, ...).
// Colour and size checks skip quoted strings and url(...) in a value.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/** Stands in for interpolated code inside a template literal. */
const MASK = "\u0001";
/** CSS punctuation that ends a declaration or starts a block or an at-rule: in a quoted string inside an interpolation it is code. */
const CSS_PUNCTUATION = /[;{}@]/g;

/** A string or template literal: its text, the same length as its source span; quoted for ' and " strings. */
type Literal = { start: number; text: string; quoted: boolean };

type Hit = { file: string; line: number; kind: "raw colour" | "font family" | "raw size"; value: string; declaration: string };

// A slash after one of these starts a regular expression, not a division.
const BEFORE_REGEX = "(,=:[!&|?{};+-*%<>~^";

/**
 * A regular expression literal from its opening slash: escapes (which may
 * escape a line end), character classes (in which a slash does not end it),
 * and other characters up to a slash or a line end; then that slash or line
 * end, and the flags.
 */
const REGEX_LITERAL = /\/(?:\\[\s\S]|\[(?:\\[\s\S]|[^\]\\\n])*\]?|[^/\\\n[])*[\s\S]?[a-z]*/y;

/** The brace depth of code inside an interpolation, and the last character that is not white space ("x" after a literal). */
type CodeState = { depth: number; previous: string };
const BRACE_DEPTH: Record<string, number> = { "{": 1, "}": -1 };

/** Finds every string and template literal in TypeScript source. */
function literals(src: string): Literal[] {
  const found: Literal[] = [];

  function quoted(pos: number): number {
    const quote = src[pos];
    let j = pos + 1;
    while (j < src.length && src[j] !== quote && src[j] !== "\n") j += src[j] === "\\" ? 2 : 1;
    found.push({ start: pos + 1, text: src.slice(pos + 1, j), quoted: true });
    return j + 1;
  }

  function template(pos: number): number {
    let j = pos + 1;
    let text = "";
    while (j < src.length && src[j] !== "`") {
      const [part, end] = templatePart(j);
      text += part;
      j = end;
    }
    found.push({ start: pos + 1, text, quoted: false });
    return j + 1;
  }

  /** One part of a template literal at j: an escape, an interpolation or one character; its text and where the next part starts. */
  function templatePart(j: number): [string, number] {
    if (src[j] === "\\") return [src.slice(j, j + 2), j + 2];
    if (src[j] === "$" && src[j + 1] === "{") return interpolation(j);
    return [src.charAt(j), j + 1];
  }

  /** An interpolation ${...} at j as masked text, with each literal inside it in its place. */
  function interpolation(j: number): [string, number] {
    const firstInner = found.length;
    const end = code(j + 2, true);
    const span = [...src.slice(j, end)].map((c): string => (c === "\n" ? "\n" : MASK));
    // Each literal inside spans its own source text, so it lands in place.
    for (const inner of found.slice(firstInner)) {
      const text = inner.quoted ? inner.text.replace(CSS_PUNCTUATION, MASK) : inner.text;
      for (let k = 0; k < text.length; k++) span[inner.start - j + k] = text[k] ?? MASK;
    }
    return [span.join(""), end];
  }

  /** Skips a regular expression literal from its opening slash to the end of its flags. */
  function regex(pos: number): number {
    REGEX_LITERAL.lastIndex = pos;
    REGEX_LITERAL.exec(src);
    return REGEX_LITERAL.lastIndex;
  }

  /** The reader of a string or template literal by its opening quote. */
  const readers: Record<string, (pos: number) => number> = { "'": quoted, '"': quoted, "`": template };

  /** Reads code from pos. Nested: stops after the } that closes an interpolation. */
  function code(pos: number, nested: boolean): number {
    const state: CodeState = { depth: 0, previous: "" };
    while (pos < src.length) {
      const end = commentEnd(pos) ?? literalEnd(pos, state);
      if (end !== undefined) pos = end;
      else if (closesInterpolation(pos, nested, state)) return pos + 1;
      else pos++;
    }
    return pos;
  }

  /** The end of a comment that starts at pos, or undefined. */
  function commentEnd(pos: number): number | undefined {
    if (src[pos] !== "/") return undefined;
    if (src[pos + 1] === "/") return lineEnd(src.indexOf("\n", pos));
    if (src[pos + 1] === "*") return lineEnd(src.indexOf("*/", pos + 2), 2);
    return undefined;
  }

  /** Where a search for a comment's end leaves off: past the end marker, or the end of the source when there is none. */
  function lineEnd(found: number, marker = 0): number {
    return found < 0 ? src.length : found + marker;
  }

  /** The end of a string, template or regular expression literal that starts at pos, or undefined. */
  function literalEnd(pos: number, state: CodeState): number | undefined {
    const c = src.charAt(pos);
    // BEFORE_REGEX.includes("") is true: a slash at the start of the code starts a regular expression.
    const read = readers[c] ?? (c === "/" && BEFORE_REGEX.includes(state.previous) ? regex : undefined);
    if (read === undefined) return undefined;
    state.previous = "x";
    return read(pos);
  }

  /** Reads one character of code; true when it is the } that closes a nested interpolation. */
  function closesInterpolation(pos: number, nested: boolean, state: CodeState): boolean {
    const c = src.charAt(pos);
    state.depth += BRACE_DEPTH[c] ?? 0;
    if (!/\s/.test(c)) state.previous = c;
    return nested && state.depth < 0;
  }

  code(0, false);
  return found;
}

/** Replaces each match with spaces (newlines kept), so offsets stay put. */
function blank(text: string, pattern: RegExp): string {
  return text.replace(pattern, (m) => m.replace(/[^\n]/g, " "));
}

const NAMED_COLOURS = (
  "aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood " +
  "cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray " +
  "darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen " +
  "darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue " +
  "firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew " +
  "hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan " +
  "lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray " +
  "lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue " +
  "mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred " +
  "midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid " +
  "palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple " +
  "rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue " +
  "slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white " +
  "whitesmoke yellow yellowgreen " +
  // System colours.
  "accentcolor accentcolortext activetext buttonborder buttonface buttontext canvas canvastext field fieldtext " +
  "graytext highlight highlighttext linktext mark marktext selecteditem selecteditemtext visitedtext"
).split(" ");

const COLOUR = new RegExp(
  "#[0-9a-f]{3,8}(?![\\w-])" +
    "|(?<![\\w-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark|device-cmyk)\\(" +
    "|(?<![\\w-])(?:" + NAMED_COLOURS.join("|") + ")(?![\\w-])",
  "gi",
);

const LENGTH_UNITS = "px|pt|pc|cm|mm|q|in|r?em|r?ex|r?cap|r?ch|r?ic|r?lh|[sld]?v(?:w|h|i|b|min|max)|cq(?:w|h|i|b|min|max)";
// A container's whole size (#34: a flow diagram scales to its region) is the
// container's 100%, as a percentage is, not a size value: it is allowed.
const WHOLE_CONTAINER = /^100cq[whib]$/i;
const isRawSize = (token: string) => parseFloat(token) !== 0 && !WHOLE_CONTAINER.test(token);
const LENGTH = new RegExp("(?<![\\w.#-])[-+]?(?:\\d*\\.\\d+|\\d+)(?:" + LENGTH_UNITS + ")(?![\\w-])", "gi");
const FONT_SIZE_KEYWORD = /(?<![\w-])(?:xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large|smaller|larger)(?![\w-])/gi;
const GLOBAL_KEYWORD = /(?<![\w-])(?:inherit|initial|unset|revert-layer|revert)(?![\w-])/gi;
// The role name may be built by an interpolation: var(--${role}-family).
const ROLE_REFERENCE = /var\(--[\w\u0001-]+\)/g;
// A declaration starts the text or follows whitespace, { or ;. The value runs
// to ; or }. A match followed by { is a selector such as a:hover.
const DECLARATION = /(^|[\s{;])(-{0,2}[a-z\u0001][\w\u0001-]*)\s*:\s*([^;{}]*)/gi;
// An at-rule up to the { of its block, or the ; of a statement (@import).
const AT_RULE_PRELUDE = /@[\w-]+[^;{}]*/g;

/** Masks role references, then quoted strings and url(...), in a value. */
function plainValue(value: string): string {
  return blank(blank(blank(value, ROLE_REFERENCE).replaceAll(MASK, " "), /"[^"]*"|'[^']*'/g), /url\([^)]*\)/gi);
}

type AddHit = (offset: number, hit: Omit<Hit, "file" | "line">) => void;

function check(file: string): Hit[] {
  const src = readFileSync(file, "utf8");
  const lineAt = (offset: number) => src.slice(0, offset).split("\n").length;
  const hits = new Map<string, Hit>();
  const add: AddHit = (offset, hit) =>
    // A literal inside an interpolation is read twice, alone and in its outer
    // template, at the same source offset: report it once.
    hits.set(offset + hit.kind + hit.value, { file, line: lineAt(offset), ...hit });
  for (const literal of literals(src)) {
    const text = blank(literal.text, /\/\*[\s\S]*?\*\//g);
    for (const m of text.matchAll(AT_RULE_PRELUDE)) checkPrelude(m[0], literal.start + m.index, add);
    for (const m of blank(text, AT_RULE_PRELUDE).matchAll(DECLARATION)) checkDeclaration(m, text, literal.start, add);
  }
  return [...hits.values()];
}

/** An at-rule prelude at offset start: its raw colours and sizes. */
function checkPrelude(prelude: string, start: number, add: AddHit): void {
  const declaration = prelude.replaceAll(MASK, "").trim().replace(/\s+/g, " ");
  for (const hit of colourAndSizeHits(plainValue(prelude))) add(start + hit.index, { kind: hit.kind, value: hit.value, declaration });
}

/** One "property: value" match in a literal's text that starts at offset literalStart. */
function checkDeclaration(m: RegExpExecArray, text: string, literalStart: number, add: AddHit): void {
  const [, , property = "", rawValue = ""] = m;
  const valueStart = m.index + m[0].length - rawValue.length;
  if (text[valueStart + rawValue.length] === "{") return;
  const prop = property.toLowerCase();
  const declaration = (property + ": " + rawValue.replaceAll(MASK, "").trim()).replace(/\s+/g, " ");
  const report = (kind: Hit["kind"], index: number, token: string) => add(literalStart + valueStart + index, { kind, value: token, declaration });
  if (prop === "font-family" || prop === "font") reportFontFamily(rawValue, report);
  const plain = plainValue(rawValue);
  const found = [...colourAndSizeHits(plain), ...(prop === "font-size" ? fontSizeKeywordHits(plain) : [])];
  for (const hit of found) report(hit.kind, hit.index, hit.value);
}

type ValueHit = { kind: Hit["kind"]; index: number; value: string };

/** Raw colours, then raw sizes, in a plain value, each with its index there. */
function colourAndSizeHits(plain: string): ValueHit[] {
  const colours = [...plain.matchAll(COLOUR)].map((c): ValueHit => ({ kind: "raw colour", index: c.index, value: c[0] }));
  const sizes = [...plain.matchAll(LENGTH)].filter((l) => isRawSize(l[0])).map((l): ValueHit => ({ kind: "raw size", index: l.index, value: l[0] }));
  return [...colours, ...sizes];
}

function fontSizeKeywordHits(plain: string): ValueHit[] {
  return [...plain.matchAll(FONT_SIZE_KEYWORD)].map((k): ValueHit => ({ kind: "raw size", index: k.index, value: k[0] }));
}

/** Any font family value other than a role reference or a global keyword. */
function reportFontFamily(rawValue: string, report: (kind: Hit["kind"], index: number, token: string) => void): void {
  const rest = blank(blank(rawValue, ROLE_REFERENCE).replaceAll(MASK, " "), GLOBAL_KEYWORD);
  const first = rest.search(/[^\s,]/);
  if (first >= 0) report("font family", first, rest.slice(first).trim());
}

function typescriptFiles(path: string): string[] {
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".ts"))
    .sort()
    .map((name) => join(path, name));
}

const paths = process.argv.slice(2);
if (paths.length === 0) {
  console.error("usage: bun scripts/check-layer-rule.ts <file or folder>...");
  process.exit(2);
}
const missing = paths.filter((path) => !existsSync(path));
if (missing.length > 0) {
  console.error("layer rule: no such path: " + missing.join(", "));
  process.exit(2);
}
const files = paths.flatMap(typescriptFiles);
const hits = files.flatMap(check);
for (const hit of hits) {
  console.error(hit.file + ":" + hit.line + ": " + hit.kind + ' "' + hit.value + '" in "' + hit.declaration + '"; use a role (D14)');
}
if (hits.length > 0) {
  console.error("layer rule: " + hits.length + " hit(s) in " + files.length + " file(s)");
  process.exit(1);
}
console.log("layer rule: " + files.length + " file(s), no raw colour, font family or size");
