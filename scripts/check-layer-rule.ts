// D14, T6: the layer rule check. Components name roles only, never a raw
// colour, font family or size. Run: bun scripts/check-layer-rule.ts <path>...
// Each path is a TypeScript file or a folder (every .ts file in it, at any
// depth). Exit 0: no hits. Exit 1: one "file:line: ..." line per hit, on stderr.
// Exit 2: a path that does not exist, or no path.
//
// What is scanned: the text of every string and template literal in the file,
// read as CSS declarations ("property: value"). Comments in the code and in the
// CSS are skipped. An interpolation ${...} counts as no value: it is code, and
// the raw values it brings in come from the style (src/render.ts writes the
// role variables and font faces this way).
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

/** A string or template literal: its text, the same length as its source span. */
type Literal = { start: number; text: string };

type Hit = { file: string; line: number; kind: "raw colour" | "font family" | "raw size"; value: string; declaration: string };

// A slash after one of these starts a regular expression, not a division.
const BEFORE_REGEX = "(,=:[!&|?{};+-*%<>~^";

/** Finds every string and template literal in TypeScript source. */
function literals(src: string): Literal[] {
  const found: Literal[] = [];

  function quoted(pos: number): number {
    const quote = src[pos];
    let j = pos + 1;
    while (j < src.length && src[j] !== quote && src[j] !== "\n") j += src[j] === "\\" ? 2 : 1;
    found.push({ start: pos + 1, text: src.slice(pos + 1, j) });
    return j + 1;
  }

  function template(pos: number): number {
    let j = pos + 1;
    let text = "";
    while (j < src.length && src[j] !== "`") {
      if (src[j] === "\\") {
        text += src.slice(j, j + 2);
        j += 2;
      } else if (src[j] === "$" && src[j + 1] === "{") {
        const end = code(j + 2, true);
        for (let k = j; k < end; k++) text += src[k] === "\n" ? "\n" : MASK;
        j = end;
      } else {
        text += src[j];
        j++;
      }
    }
    found.push({ start: pos + 1, text });
    return j + 1;
  }

  function regex(pos: number): number {
    let j = pos + 1;
    let inClass = false;
    while (j < src.length && src[j] !== "\n") {
      const c = src[j];
      if (c === "\\") j++;
      else if (c === "[") inClass = true;
      else if (c === "]") inClass = false;
      else if (c === "/" && !inClass) break;
      j++;
    }
    j++;
    while (j < src.length && /[a-z]/.test(src[j] ?? "")) j++;
    return j;
  }

  /** Reads code from pos. Nested: stops after the } that closes an interpolation. */
  function code(pos: number, nested: boolean): number {
    let depth = 0;
    let previous = "";
    while (pos < src.length) {
      const c = src[pos] ?? "";
      const next = src[pos + 1];
      if (c === "/" && next === "/") {
        const end = src.indexOf("\n", pos);
        pos = end < 0 ? src.length : end;
      } else if (c === "/" && next === "*") {
        const end = src.indexOf("*/", pos + 2);
        pos = end < 0 ? src.length : end + 2;
      } else if (c === "'" || c === '"' || c === "`") {
        pos = c === "`" ? template(pos) : quoted(pos);
        previous = "x";
      } else if (c === "/" && (previous === "" || BEFORE_REGEX.includes(previous))) {
        pos = regex(pos);
        previous = "x";
      } else {
        if (nested && c === "{") depth++;
        if (nested && c === "}") {
          if (depth === 0) return pos + 1;
          depth--;
        }
        if (!/\s/.test(c)) previous = c;
        pos++;
      }
    }
    return pos;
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
const LENGTH = new RegExp("(?<![\\w.#-])[-+]?(?:\\d*\\.\\d+|\\d+)(?:" + LENGTH_UNITS + ")(?![\\w-])", "gi");
const FONT_SIZE_KEYWORD = /(?<![\w-])(?:xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large|smaller|larger)(?![\w-])/gi;
const GLOBAL_KEYWORD = /(?<![\w-])(?:inherit|initial|unset|revert-layer|revert)(?![\w-])/gi;
// The role name may be built by an interpolation: var(--${role}-family).
const ROLE_REFERENCE = /var\(--[\w\u0001-]+\)/g;
// A declaration starts the text or follows whitespace, { or ;. The value runs
// to ; or }. A match followed by { is a selector such as a:hover.
const DECLARATION = /(^|[\s{;])(-{0,2}[a-z\u0001][\w\u0001-]*)\s*:\s*([^;{}]*)/gi;

function check(file: string): Hit[] {
  const src = readFileSync(file, "utf8");
  const lineAt = (offset: number) => src.slice(0, offset).split("\n").length;
  const hits: Hit[] = [];
  for (const literal of literals(src)) {
    const text = blank(literal.text, /\/\*[\s\S]*?\*\//g);
    for (const m of text.matchAll(DECLARATION)) {
      const [, , property = "", rawValue = ""] = m;
      const valueStart = (m.index ?? 0) + m[0].length - rawValue.length;
      if (text[valueStart + rawValue.length] === "{") continue;
      const value = blank(rawValue, ROLE_REFERENCE).replaceAll(MASK, " ");
      const prop = property.toLowerCase();
      const declaration = (property + ": " + rawValue.replaceAll(MASK, "").trim()).replace(/\s+/g, " ");
      const report = (kind: Hit["kind"], index: number, token: string) =>
        hits.push({ file, line: lineAt(literal.start + valueStart + index), kind, value: token, declaration });

      if (prop === "font-family" || prop === "font") {
        const rest = blank(value, GLOBAL_KEYWORD);
        const first = rest.search(/[^\s,]/);
        if (first >= 0) report("font family", first, rest.slice(first).trim());
      }
      const plain = blank(blank(value, /"[^"]*"|'[^']*'/g), /url\([^)]*\)/gi);
      for (const c of plain.matchAll(COLOUR)) report("raw colour", c.index ?? 0, c[0]);
      for (const l of plain.matchAll(LENGTH)) {
        if (parseFloat(l[0]) !== 0) report("raw size", l.index ?? 0, l[0]);
      }
      if (prop === "font-size") for (const k of plain.matchAll(FONT_SIZE_KEYWORD)) report("raw size", k.index ?? 0, k[0]);
    }
  }
  return hits;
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
