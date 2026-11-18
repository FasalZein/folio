import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { STYLED_PARTS } from "./components/index";
import { FolioError } from "./errors";
import { NotAFontError, readFontFile, type FontFileFacts } from "./font-file";
import type { Kit } from "./kit";
import { ROLE_NAMES, ROLES, TYPE_FIELDS, type RoleKind, type RoleName, type TypeField } from "./roles";

// D26: a style is data only. A style file is JSON with exactly these keys.
const STYLE_KEYS = ["name", "fonts", "variants", "roles"] as const;
const FONT_KEYS = ["family", "file", "weight", "style"] as const;
const STYLE_FILE = "style.json";
const SHIPPED_STYLES = join(import.meta.dir, "..", "styles");

export type TypeValue = { family: string; size: string; weight: number; "line-height": number; tracking: string };
export type RoleValues = { [R in RoleName]: (typeof ROLES)[R] extends "type" ? TypeValue : (typeof ROLES)[R] extends "count" | "factor" ? number : string };

export type FontFile = { family: string; path: string; weight: string; style: "normal" | "italic" } & FontFileFacts;

/** D26: component name to the variant the style chooses, for every component. */
export type ComponentVariants = ReadonlyMap<string, string>;

/** D115: the brand kit a build applies over the style: its name and the roles it set, so a check can name the kit, and its logos (#109). */
export type AppliedKit = { name: string; roles: ReadonlySet<RoleName>; logos: Kit["logos"] };

export type Style = { name: string; fonts: FontFile[]; variants: ComponentVariants; roles: RoleValues; kit?: AppliedKit };

export class StyleError extends FolioError {}

// Value shapes. They also keep CSS out of a style file: a value can only be a
// colour, a length, a number or a plain font family name.
export const COLOUR = /^#[0-9a-fA-F]{6}$/;
const ABSOLUTE_UNITS = ["px", "pt", "mm", "cm", "in"];
// D73: on a slide a type size is multiplied by the slide type scale; an em size
// is relative to its parent, which is already scaled, so it would scale twice (#51).
const TYPE_SIZE_UNITS = [...ABSOLUTE_UNITS, "rem"];
const LENGTH = lengthShape([...TYPE_SIZE_UNITS, "em"]);
const ABSOLUTE_LENGTH = lengthShape(ABSOLUTE_UNITS);
const TYPE_SIZE = lengthShape(TYPE_SIZE_UNITS);
export const FAMILY = /^[A-Za-z0-9 ]+$/;
const FONT_WEIGHT = /^\d{1,4}( \d{1,4})?$/;
const MAX_FONT_WEIGHT = 1000;

export type Json = Record<string, unknown>;

function lengthShape(units: readonly string[]): RegExp {
  return new RegExp(`^(0|-?(\\d+(\\.\\d+)?|\\.\\d+)(${units.join("|")}))$`);
}

/** "a length in px, pt or mm": the words of a failure for a length limited to these units. */
function lengthIn(units: readonly string[]): string {
  return `a length in ${units.slice(0, -1).join(", ")} or ${units.at(-1)}`;
}

export function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Resolves a style name (a folder in styles/) or a path to a style file or its
 * folder. A relative path resolves against baseDir.
 */
/** A slash, a backslash or a .json ending makes a style reference a path; otherwise it names a shipped style. */
export const isStylePath = (ref: string): boolean => /[/\\]|\.json$/.test(ref);

function styleFilePath(ref: string, baseDir: string): string {
  const path = isStylePath(ref) ? resolve(baseDir, ref) : join(SHIPPED_STYLES, ref, STYLE_FILE);
  const file = existsSync(path) && statSync(path).isDirectory() ? join(path, STYLE_FILE) : path;
  if (!existsSync(file)) throw new StyleError(`style not found: ${ref}`);
  return file;
}

export function checkKeys(where: string, value: Json, expected: readonly string[], what: string): void {
  const missing = expected.filter((key) => !(key in value));
  if (missing.length > 0) {
    throw new StyleError(`${where}: missing ${what}${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}`);
  }
  const unknown = Object.keys(value).filter((key) => !expected.includes(key));
  if (unknown.length > 0) {
    throw new StyleError(`${where}: unknown key${unknown.length > 1 ? "s" : ""}: ${unknown.join(", ")}`);
  }
}

export function fail(where: string, key: string, expected: string, value: unknown): never {
  throw new StyleError(`${where}: ${key} must be ${expected}, got ${JSON.stringify(value)}`);
}

export function str(where: string, key: string, value: unknown, shape: RegExp, expected: string): string {
  if (typeof value !== "string" || !shape.test(value)) fail(where, key, expected, value);
  return value;
}

function num(where: string, key: string, value: unknown, ok: (n: number) => boolean, expected: string): number {
  if (typeof value !== "number" || !ok(value)) fail(where, key, expected, value);
  return value;
}

function typeValue(where: string, role: string, value: unknown): TypeValue {
  if (!isObject(value)) fail(where, role, "an object", value);
  checkKeys(where, value, TYPE_FIELDS, `field in ${role}`);
  const field = (name: TypeField) => `${role}.${name}`;
  return {
    family: str(where, field("family"), value.family, FAMILY, "a font family name"),
    size: str(where, field("size"), value.size, TYPE_SIZE, lengthIn(TYPE_SIZE_UNITS)),
    weight: typeWeight(where, field("weight"), value.weight),
    "line-height": num(where, field("line-height"), value["line-height"], (n) => n > 0, "a positive number"),
    tracking: str(where, field("tracking"), value.tracking, LENGTH, "a length"),
  };
}

/** The weight of a type role: a whole number from 1 to 1000. */
export const typeWeight = (where: string, key: string, value: unknown): number => num(where, key, value, (n) => Number.isInteger(n) && n >= 1 && n <= MAX_FONT_WEIGHT, "a font weight from 1 to 1000");

/** The check and parse of one role value, per role kind. */
const ROLE_VALUE_CHECKS: Record<RoleKind, (where: string, role: string, value: unknown) => unknown> = {
  colour: (where, role, value) => str(where, role, value, COLOUR, "a colour like #1a2b3c"),
  length: (where, role, value) => str(where, role, value, LENGTH, "a length"),
  "absolute-length": (where, role, value) => str(where, role, value, ABSOLUTE_LENGTH, lengthIn(ABSOLUTE_UNITS)),
  count: (where, role, value) => num(where, role, value, (n) => Number.isInteger(n) && n > 0, "a positive whole number"),
  factor: (where, role, value) => num(where, role, value, (n) => Number.isFinite(n) && n > 0, "a positive number"),
  type: typeValue,
};

function roleValues(where: string, roles: Json): RoleValues {
  checkKeys(where, roles, ROLE_NAMES, "role");
  const values: Record<string, unknown> = {};
  for (const role of ROLE_NAMES) values[role] = ROLE_VALUE_CHECKS[ROLES[role]](where, role, roles[role]);
  // Every role was checked against its kind above.
  return values as RoleValues;
}

/**
 * D26: the style chooses one variant per component; a source does not. A
 * component with one variant needs no entry; one with more needs an entry.
 */
function componentVariants(where: string, value: unknown): ComponentVariants {
  if (!isObject(value)) fail(where, "variants", "an object of component names to variant names", value);
  const known = STYLED_PARTS.map((part) => part.name);
  const unknown = Object.keys(value).filter((name) => !known.includes(name));
  if (unknown.length > 0) {
    throw new StyleError(`${where}: variants: unknown component${unknown.length > 1 ? "s" : ""}: ${unknown.join(", ")} (known: ${known.join(", ")})`);
  }
  const chosen = new Map<string, string>();
  for (const { name, variants } of STYLED_PARTS) chosen.set(name, chosenVariant(where, name, variants, value[name]));
  return chosen;
}

/** The variant the style chooses for one component: its entry, or the only variant when it has no entry. */
function chosenVariant(where: string, name: string, variants: readonly string[], variant: unknown): string {
  const allowed = `allowed: ${variants.join(", ")}`;
  if (variant === undefined) {
    if (variants.length > 1) throw new StyleError(`${where}: variants: no variant for component "${name}" (${allowed})`);
    return variants[0]!;
  }
  if (typeof variant === "string" && variants.includes(variant)) return variant;
  throw new StyleError(`${where}: variants: component "${name}": unknown variant ${JSON.stringify(variant)} (${allowed})`);
}

export function fontFiles(where: string, styleDir: string, fonts: unknown): FontFile[] {
  if (!Array.isArray(fonts) || fonts.length === 0) fail(where, "fonts", "a list of font files", fonts);
  return fonts.map((font, n) => {
    const at = `fonts[${n}]`;
    if (!isObject(font)) fail(where, at, "an object", font);
    checkKeys(`${where}: ${at}`, font, FONT_KEYS, "key");
    if (typeof font.file !== "string") fail(where, `${at}.file`, "a path", font.file);
    const path = resolve(styleDir, font.file);
    if (!existsSync(path)) throw new StyleError(`${where}: font file not found: ${font.file}`);
    const facts = fontFacts(where, `${at}.file ${font.file}`, path);
    if (font.style !== "normal" && font.style !== "italic") fail(where, `${at}.style`, '"normal" or "italic"', font.style);
    return {
      family: str(where, `${at}.family`, font.family, FAMILY, "a font family name"),
      path,
      weight: str(where, `${at}.weight`, String(font.weight), FONT_WEIGHT, "a font weight or a range like 100 900"),
      style: font.style,
      ...facts,
    };
  });
}

/** D31: a font file must be a TrueType or OpenType font, checked before anything is printed. */
function fontFacts(where: string, entry: string, path: string): FontFileFacts {
  try {
    return readFontFile(path);
  } catch (error) {
    if (error instanceof NotAFontError) throw new StyleError(`${where}: ${entry}: ${error.message}`);
    throw error;
  }
}

/**
 * Loads and checks a style file. A relative path resolves against baseDir
 * (default: the working folder). Every failure names the style file and the role or key.
 */
export function loadStyle(ref: string, baseDir = process.cwd()): Style {
  const file = styleFilePath(ref, baseDir);
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new StyleError(`style file ${file}: not valid JSON: ${(error as Error).message}`);
  }
  const where = `style file ${file}`;
  if (!isObject(data)) fail(where, "the file", "a JSON object", data);
  checkKeys(where, data, STYLE_KEYS, "key");
  if (typeof data.name !== "string" || data.name === "") fail(where, "name", "a non-empty string", data.name);
  if (!isObject(data.roles)) fail(where, "roles", "an object", data.roles);

  const variants = componentVariants(where, data.variants);
  const roles = roleValues(where, data.roles);
  const fonts = fontFiles(where, dirname(file), data.fonts);
  checkRoleFonts(where, roles, fonts);
  return { name: data.name, fonts, variants, roles };
}

/** D31: the build fails when a type role's family has no font file. */
export function checkRoleFonts(where: string, roles: RoleValues, fonts: readonly FontFile[]): void {
  for (const role of ROLE_NAMES) {
    const value = roles[role];
    if (typeof value === "object" && !fonts.some((font) => font.family === value.family)) {
      throw new StyleError(`${where}: no font file for family "${value.family}" in role ${role}`);
    }
  }
}

/** D97: the name of every shipped style, one per folder in styles/. */
export function shippedStyleNames(): string[] {
  return readdirSync(SHIPPED_STYLES, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

/**
 * D97: the path of each font file that a shipped style's file names and that is
 * not on disk. A style file that does not list its fonts gives none: loadStyle
 * reports that fault.
 */
export function missingFontFiles(name: string): string[] {
  const styleDir = join(SHIPPED_STYLES, name);
  let fonts: unknown;
  try {
    fonts = (JSON.parse(readFileSync(join(styleDir, STYLE_FILE), "utf8")) as Json).fonts;
  } catch {
    return [];
  }
  if (!Array.isArray(fonts)) return [];
  return fonts
    .map((font: unknown) => (isObject(font) && typeof font.file === "string" ? resolve(styleDir, font.file) : undefined))
    .filter((path): path is string => path !== undefined && !existsSync(path));
}

const POINTS_PER = { pt: 1, px: 0.75, in: 72, mm: 72 / 25.4, cm: 72 / 2.54 } as const;
/** CSS's initial font size, 16px: what rem means when the body size itself is in rem. */
const CSS_INITIAL_FONT_PT = 12;

/** A style length (LENGTH above) in points. rem and em are the print body size: the root font size of both deck renderers. */
export function lengthPt(value: string, remPt: number): number {
  const match = /^(-?[\d.]+)([a-z]*)$/.exec(value);
  if (match === null) throw new StyleError(`not a length: ${value}`);
  const amount = Number(match[1]);
  return amount * unitPt(match[2] ?? "", remPt);
}

/** The points in one unit of a style length; a bare number is in points. */
function unitPt(unit: string, remPt: number): number {
  if (unit === "rem" || unit === "em") return remPt;
  if (unit === "") return 1;
  return POINTS_PER[unit as keyof typeof POINTS_PER];
}

/** The print body size in points: what rem means on a deck (D73), for the PowerPoint text sizes and the HTML renderer's placed drawings. */
export const bodySizePt = (style: Style): number => lengthPt(style.roles.body.size, CSS_INITIAL_FONT_PT);

/** True when a style weight ("400", or a variable font's range "100 900") holds the weight. */
export function holdsWeight(weight: string, wanted: number): boolean {
  const [low = NaN, high = low] = weight.split(/\s+/).map(Number);
  return low <= wanted && wanted <= high;
}
