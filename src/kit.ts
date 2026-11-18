import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { parseDocument } from "yaml";
import { embeddingForbidden } from "./font-file";
import { FrontMatterError } from "./front-matter";
import { yamlValues } from "./yaml-values";
import { ROLE_NAMES, ROLES, TYPE_FIELDS, type RoleName, type TypeRoleName } from "./roles";
import { checkKeys, checkRoleFonts, COLOUR, FAMILY, fail, fontFiles, isObject, isStylePath, loadStyle, str, StyleError, typeWeight, type FontFile, type Json, type RoleValues, type Style, type TypeValue } from "./style";

// D25, D28, D115, D116: a brand kit is one company's brand, in a folder outside
// this repository (D29). Its kit.json names the kit and holds colour role
// values, the family and weight of type roles, font files, a light and a dark
// logo file and a default style. A kit overrides only those roles of the style;
// every other value stays the style's. The source names the kit folder with
// the front matter key "kit"; every kit fault fails at that front matter line.
// D29, D117: the kit register maps a kit name to its folder, so front matter
// may name a kit instead of giving its path. D118: the optional voice.md lists
// banned items (src/voice.ts checks the source). Later tickets extend this
// module: the logo drawing (#109).

const KIT_FILE = "kit.json";
const VOICE_FILE = "voice.md";
const VOICE_KEYS = ["banned"] as const;
const FENCE = "---";
const KIT_KEYS = ["name", "style", "colours", "type", "fonts", "logos"] as const;
const REQUIRED_KIT_KEYS = ["name", "logos"] as const;
/** D116: a kit sets these fields of a type role; the other type fields stay with the style. */
const KIT_TYPE_FIELDS = ["family", "weight"] as const;
const LOGO_KEYS = ["light", "dark"] as const;
const NOT_EMPTY = /\S/;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const LOGO_FORMATS = { ".png": "png", ".svg": "svg" } as const;
/** D117: the kit register, a JSON object of kit name to absolute kit folder, in the user's home folder. */
const REGISTER_PATH = [".config", "folio", "kits.json"] as const;
/** A register name; it has no slash, so it never reads as a path. */
const KIT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
/** A slash or a backslash makes a front matter kit a path; other text is a register name (as a style name, src/style.ts). */
const KIT_PATH = /[/\\]/;

type ColourRoleName = { [Name in RoleName]: (typeof ROLES)[Name] extends "colour" ? Name : never }[RoleName];
type KitTypeValue = Partial<Pick<TypeValue, (typeof KIT_TYPE_FIELDS)[number]>>;
export type LogoFormat = (typeof LOGO_FORMATS)[keyof typeof LOGO_FORMATS];
/** A checked logo file: its bytes and its intrinsic size (any unit; the drawing uses only the proportions). */
export type Logo = { path: string; format: LogoFormat; data: Buffer; width: number; height: number };

export type Kit = {
  name: string;
  /** The absolute kit folder; a default style path is relative to it. */
  folder: string;
  /** D25: the style the kit names as its default, used when neither --style nor front matter names one (D117). */
  style: string | undefined;
  colours: Partial<Record<ColourRoleName, string>>;
  type: Partial<Record<TypeRoleName, KitTypeValue>>;
  fonts: FontFile[];
  logos: Record<(typeof LOGO_KEYS)[number], Logo>;
  /** D118: the kit's voice.md, or undefined when the kit has none (then nothing is banned). */
  voice: Voice | undefined;
};

/** D118: a voice file's path and the banned items of its front matter. Its Markdown body is copy rules for the agent. */
export type Voice = { path: string; banned: readonly string[] };

/** Where the front matter names the kit: the source as written and the line of its "kit" key. */
export type KitPlace = { file: string; line: number };

const COLOUR_ROLE_NAMES = ROLE_NAMES.filter((role): role is ColourRoleName => ROLES[role] === "colour");
const TYPE_ROLE_NAMES = ROLE_NAMES.filter((role): role is TypeRoleName => ROLES[role] === "type");

/**
 * Loads and checks the kit that ref names: a register name, or a path to a
 * kit folder relative to baseDir (the source's folder). Every fault throws a
 * FrontMatterError at the kit line.
 */
export function loadKit(ref: string, baseDir: string, at: KitPlace): Kit {
  return atKitLine(at, () => findKit(ref, baseDir));
}

/** The kit that ref names (a register name, or a path relative to baseDir); a fault throws a StyleError. */
export function findKit(ref: string, baseDir: string): Kit {
  return readKit(KIT_PATH.test(ref) ? resolve(baseDir, ref) : registeredFolder(ref));
}

/** True when a front matter kit value is a path, not a register name. */
export const isKitPath = (ref: string) => KIT_PATH.test(ref);

/**
 * D117: checks the kit folder at path (relative to the working folder) and
 * writes it under name in the register; a name already there takes the new
 * path. An invalid kit throws, and the register stays as it was.
 */
export function addKit(name: string, path: string): string {
  if (!KIT_NAME.test(name)) throw new StyleError(`kit name "${name}" must be letters, digits, ".", "_" or "-", starting with a letter or digit`);
  const folder = resolve(path);
  readKit(folder);
  const file = registerFile();
  const register = { ...readRegister(), [name]: folder };
  mkdirSync(dirname(file), { recursive: true });
  // Written in full to a side file, then renamed over the register, so a failed write never leaves half a register.
  const next = `${file}.${process.pid}.tmp`;
  writeFileSync(next, JSON.stringify(register, null, 2) + "\n");
  renameSync(next, file);
  return `kit ${name}: ${folder}`;
}

/** D117: one line per registered kit, by name: its name and its folder. */
export function listKits(): string {
  const entries = Object.entries(readRegister()).sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) return "no kits in the register; add one with: folio kit add <name> <kit folder>";
  const width = Math.max(...entries.map(([name]) => name.length));
  return entries.map(([name, folder]) => `${name.padEnd(width)}  ${folder}`).join("\n");
}

function registerFile(): string {
  return join(homedir(), ...REGISTER_PATH);
}

/** The register's names and folders; no register file is an empty register. */
function readRegister(): Record<string, string> {
  const file = registerFile();
  if (!existsSync(file)) return {};
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new StyleError(`kit register ${file}: not valid JSON: ${(error as Error).message}`);
  }
  if (!isObject(data) || !Object.values(data).every((folder) => typeof folder === "string")) fail(`kit register ${file}`, "the file", "a JSON object of kit names to kit folders", data);
  return data as Record<string, string>;
}

function registeredFolder(name: string): string {
  const register = readRegister();
  const folder = Object.hasOwn(register, name) ? register[name] : undefined;
  if (folder === undefined) throw new StyleError(`kit "${name}" is not in the kit register; add it with: folio kit add ${name} <kit folder> (or give a path, such as ./${name})`);
  return folder;
}

/**
 * D28, D115: the style with the kit's values over it. A role the kit leaves
 * out keeps the style's value. Kit font files come before the style's, and
 * every type role's family must have a font file (D31).
 */
export function applyKit(style: Style, kit: Kit, at: KitPlace): Style {
  const roles: Record<string, unknown> = { ...style.roles, ...kit.colours };
  for (const role of TYPE_ROLE_NAMES) roles[role] = { ...style.roles[role], ...kit.type[role] };
  // A family the kit supplies drops the style's files of that family, so Chrome draws the kit's file, which the checks measure.
  const kitFamilies = new Set(kit.fonts.map((font) => font.family));
  const fonts = [...kit.fonts, ...style.fonts.filter((font) => !kitFamilies.has(font.family))];
  // Every colour role is a checked colour and every type role a whole TypeValue: the style's, with checked kit fields.
  const kitRoles = roles as RoleValues;
  atKitLine(at, () => checkRoleFonts(`kit "${kit.name}"`, kitRoles, fonts));
  const set = [...Object.keys(kit.colours), ...Object.keys(kit.type)] as RoleName[];
  return { ...style, roles: kitRoles, fonts, kit: { name: kit.name, roles: new Set(set), logos: kit.logos } };
}

/** D25: the kit's default style, a style name or a path relative to the kit folder; a kit with none fails at the kit line. */
export function kitDefaultStyle(kit: Kit, at: KitPlace): Style {
  const ref = kit.style;
  if (ref === undefined) throw new FrontMatterError(at.file, [{ line: at.line, key: "kit", reason: `kit "${kit.name}" names no default style; add a style key to the front matter` }]);
  return atKitLine(at, () => loadStyle(ref, kit.folder));
}

/** Runs a kit step; a fault it finds becomes a front matter problem at the kit line. */
function atKitLine<T>(at: KitPlace, step: () => T): T {
  try {
    return step();
  } catch (error) {
    if (error instanceof StyleError) throw new FrontMatterError(at.file, [{ line: at.line, key: "kit", reason: error.message }]);
    throw error;
  }
}

function readKit(folder: string): Kit {
  if (!existsSync(folder) || !statSync(folder).isDirectory()) throw new StyleError(`kit folder not found: ${folder}`);
  const file = join(folder, KIT_FILE);
  if (!existsSync(file)) throw new StyleError(`kit folder ${folder}: no ${KIT_FILE}`);
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new StyleError(`kit file ${file}: not valid JSON: ${(error as Error).message}`);
  }
  const where = `kit file ${file}`;
  if (!isObject(data)) fail(where, "the file", "a JSON object", data);
  checkOptionalKeys(where, data, KIT_KEYS, REQUIRED_KIT_KEYS);
  return {
    name: str(where, "name", data.name, NOT_EMPTY, "a non-empty string"),
    folder,
    style: data.style === undefined ? undefined : kitStyle(where, folder, str(where, "style", data.style, NOT_EMPTY, "a style name or path")),
    colours: data.colours === undefined ? {} : kitColours(where, data.colours),
    type: data.type === undefined ? {} : kitType(where, data.type),
    fonts: data.fonts === undefined ? [] : kitFonts(where, folder, data.fonts),
    logos: kitLogos(where, folder, data.logos),
    voice: readVoice(join(folder, VOICE_FILE)),
  };
}

/**
 * D118: voice.md may start with front matter, YAML between two "---" lines,
 * whose key "banned" lists the banned items, each a non-empty string. The
 * rest is copy rules for the agent; folio does not read it.
 */
function readVoice(path: string): Voice | undefined {
  if (!existsSync(path)) return undefined;
  const where = `voice file ${path}`;
  const lines = readFileSync(path, "utf8").split("\n");
  if (lines[0]?.trimEnd() !== FENCE) return { path, banned: [] };
  const close = lines.findIndex((line, i) => i > 0 && line.trimEnd() === FENCE);
  if (close < 0) throw new StyleError(`${where}: no closing "${FENCE}" line after its front matter`);
  const yaml = lines.slice(1, close).join("\n");
  const doc = parseDocument(yaml);
  const [error] = doc.errors;
  if (error !== undefined) throw new StyleError(`${where}: front matter is not valid YAML: ${(error.message.split("\n")[0] ?? "").replace(/ at line \d+, column \d+:$/, "")}`);
  const read = yamlValues(doc, yaml);
  if ("reason" in read) throw new StyleError(`${where}: front matter is not valid YAML: ${read.reason}`);
  const data = read.value ?? {};
  if (!isObject(data)) fail(where, "the front matter", "keys", data);
  checkOptionalKeys(where, data, VOICE_KEYS, []);
  return { path, banned: data.banned === undefined ? [] : bannedList(where, data.banned) };
}

function bannedList(where: string, value: unknown): string[] {
  if (!Array.isArray(value)) fail(where, "banned", "a list of banned items, one \"- item\" per line", value);
  return value.map((item: unknown, i) => str(where, `banned item ${i + 1}`, item, NOT_EMPTY, "a non-empty string"));
}

/** Fails on a key outside allowed or a missing required key. */
function checkOptionalKeys(where: string, value: Json, allowed: readonly string[], required: readonly string[]): void {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) throw new StyleError(`${where}: unknown key${unknown.length > 1 ? "s" : ""}: ${unknown.join(", ")} (allowed: ${allowed.join(", ")})`);
  const missing = required.filter((key) => !(key in value));
  if (missing.length > 0) throw new StyleError(`${where}: missing key${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}`);
}

/** Fails on a role name that is not a role of the given kind. */
function checkRole<Name extends RoleName>(where: string, group: string, role: string, names: readonly Name[], kind: string): asserts role is Name {
  if (names.includes(role as Name)) return;
  const reason = role in ROLES ? `"${role}" is not a ${kind} role` : `unknown role "${role}"`;
  throw new StyleError(`${where}: ${group}: ${reason} (${kind} roles: ${names.join(", ")})`);
}

function kitColours(where: string, value: unknown): Kit["colours"] {
  if (!isObject(value)) fail(where, "colours", "an object of colour roles to colours", value);
  const colours: Kit["colours"] = {};
  for (const [role, colour] of Object.entries(value)) {
    checkRole(where, "colours", role, COLOUR_ROLE_NAMES, "colour");
    colours[role] = str(where, `colours.${role}`, colour, COLOUR, "a colour like #1a2b3c");
  }
  return colours;
}

function kitType(where: string, value: unknown): Kit["type"] {
  if (!isObject(value)) fail(where, "type", "an object of type roles to a family and a weight", value);
  const type: Kit["type"] = {};
  for (const [role, entry] of Object.entries(value)) {
    checkRole(where, "type", role, TYPE_ROLE_NAMES, "type");
    type[role] = kitTypeValue(where, `type.${role}`, entry);
  }
  return type;
}

function kitTypeValue(where: string, key: string, entry: unknown): KitTypeValue {
  if (!isObject(entry)) fail(where, key, "an object with a family, a weight or both", entry);
  for (const field of Object.keys(entry)) {
    if (KIT_TYPE_FIELDS.includes(field as (typeof KIT_TYPE_FIELDS)[number])) continue;
    const reason = (TYPE_FIELDS as readonly string[]).includes(field)
      ? "a kit sets only the family and the weight of a type role; size, line height and tracking stay with the style (D116)"
      : `unknown field (allowed: ${KIT_TYPE_FIELDS.join(", ")})`;
    throw new StyleError(`${where}: ${key}.${field}: ${reason}`);
  }
  const value: KitTypeValue = {};
  if (entry.family !== undefined) value.family = str(where, `${key}.family`, entry.family, FAMILY, "a font family name");
  if (entry.weight !== undefined) value.weight = typeWeight(where, `${key}.weight`, entry.weight);
  return value;
}

/** D31: kit fonts take the style font checks, and a font whose embedding flag forbids embedding fails here. */
function kitFonts(where: string, folder: string, value: unknown): FontFile[] {
  if (Array.isArray(value)) value.forEach((font, n) => isObject(font) && typeof font.file === "string" && insideKit(where, `fonts[${n}].file`, folder, font.file));
  const fonts = fontFiles(where, folder, value);
  for (const font of fonts) {
    const forbidden = embeddingForbidden(font.fsType);
    if (forbidden !== undefined) {
      throw new StyleError(`${where}: font file ${font.path} may not be embedded: its embedding flag (OS/2 fsType 0x${font.fsType.toString(16).padStart(4, "0")}) says ${forbidden} (D31)`);
    }
  }
  return fonts;
}

/**
 * #106 review: a font, logo or default style path in kit.json stays inside the kit folder, so a
 * kit cannot draw a file from elsewhere into an output. A file that exists is
 * compared by its real path, so a link inside the kit to a file outside fails too.
 */
function insideKit(where: string, key: string, folder: string, file: string): string {
  const path = resolve(folder, file);
  const [base, target] = existsSync(path) ? [realpathSync(folder), realpathSync(path)] : [folder, path];
  const rel = relative(base, target);
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new StyleError(`${where}: ${key}: ${file} is outside the kit folder ${folder}; a kit file must be inside its kit folder`);
  return path;
}

/** D25: a default style path, like the kit's other files, stays inside the kit folder; a style name is a shipped style. */
function kitStyle(where: string, folder: string, ref: string): string {
  if (isStylePath(ref)) insideKit(where, "style", folder, ref);
  return ref;
}

/** D115: a light and a dark logo file, each a PNG or an SVG file, drawn on pages by src/logos.ts (#109, D119). */
function kitLogos(where: string, folder: string, value: unknown): Kit["logos"] {
  if (!isObject(value)) fail(where, "logos", "an object with a light and a dark logo file", value);
  checkKeys(`${where}: logos`, value, LOGO_KEYS, "logo");
  return { light: logoFile(where, folder, "light", value.light), dark: logoFile(where, folder, "dark", value.dark) };
}

function logoFile(where: string, folder: string, which: string, value: unknown): Logo {
  const key = `logos.${which}`;
  if (typeof value !== "string" || value === "") fail(where, key, "a path", value);
  const path = insideKit(where, key, folder, value);
  if (!existsSync(path) || !statSync(path).isFile()) throw new StyleError(`${where}: ${key}: logo file not found: ${value}`);
  const format = LOGO_FORMATS[extname(path).toLowerCase() as keyof typeof LOGO_FORMATS];
  if (format === undefined) throw new StyleError(`${where}: ${key}: ${value} must be a PNG (.png) or SVG (.svg) file`);
  const data = readFileSync(path);
  const valid = format === "png" ? data.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE) : data.toString("utf8").includes("<svg");
  if (!valid) throw new StyleError(`${where}: ${key}: ${value} is not a ${format.toUpperCase()} file`);
  const size = format === "png" ? pngSize(data) : svgSize(data.toString("utf8"));
  if (size === undefined) throw new StyleError(`${where}: ${key}: ${value} has no size: give its svg element a width and a height in px, or a viewBox`);
  return { path, format, data, ...size };
}

// PNG specification 11.2.2: the IHDR chunk comes first; its width and height are the uint32 at bytes 16 and 20.
const PNG_WIDTH_AT = 16;
const PNG_HEIGHT_AT = 20;
const PNG_HEADER_LENGTH = 24;

function pngSize(data: Buffer): { width: number; height: number } | undefined {
  if (data.length < PNG_HEADER_LENGTH) return undefined;
  return positive(data.readUInt32BE(PNG_WIDTH_AT), data.readUInt32BE(PNG_HEIGHT_AT));
}

/** As Chrome sizes an SVG image: its width and height in px, else its viewBox. */
function svgSize(text: string): { width: number; height: number } | undefined {
  const root = /<svg\b[^>]*>/.exec(text)?.[0] ?? "";
  const px = (name: string) => Number(new RegExp(`\\s${name}\\s*=\\s*["']\\s*([\\d.]+)\\s*(?:px)?\\s*["']`).exec(root)?.[1]);
  const box = /\sviewBox\s*=\s*["']\s*[-\d.e]+[\s,]+[-\d.e]+[\s,]+([\d.e]+)[\s,]+([\d.e]+)\s*["']/.exec(root);
  return positive(px("width"), px("height")) ?? positive(Number(box?.[1]), Number(box?.[2]));
}

function positive(width: number, height: number): { width: number; height: number } | undefined {
  return width > 0 && height > 0 ? { width, height } : undefined;
}
