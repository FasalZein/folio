// D50, D61, D96: the skill names only commands, flags, components, slide
// layouts, document types, styles and front matter keys that the command knows.
// T1: every known name is read from what the command prints (the usage text,
// `folio describe`, `folio doctor`, and the front matter errors of a build),
// never from src/. The skill's convention: such names are written in code
// (`...` or a fenced block), so prose words such as "folio builds" are not checked.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const cli = join(root, "src", "cli.ts");
const skillDir = join(root, "skill");
const BUILD_TIMEOUT_MS = 60_000;
// The setup runs four command subprocesses, one of them a Chrome launch (doctor);
// bun's 5 s hook default failed under host load.
const SETUP_TIMEOUT_MS = 60_000;

function folio(...args: string[]) {
  const run = Bun.spawnSync(["bun", cli, ...args], { stdout: "pipe", stderr: "pipe" });
  return { exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
}

/** Every Markdown file of the skill, with its text. */
function skillFiles(): { name: string; text: string }[] {
  return readdirSync(skillDir)
    .filter((name) => name.endsWith(".md"))
    .map((name) => ({ name, text: readFileSync(join(skillDir, name), "utf8") }));
}

/** The text in code: each fenced block and each inline code span. */
function codeParts(markdown: string): { fences: string[]; spans: string[] } {
  const fences: string[] = [];
  const rest = markdown.replace(/^(`{3,})[^\n]*\n([\s\S]*?)^\1\s*$/gm, (_all, _fence: string, body: string) => {
    fences.push(body);
    return "";
  });
  const spans = [...rest.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]!);
  return { fences, spans };
}

type Known = { commands: Set<string>; flags: Set<string>; components: Set<string>; layouts: Set<string>; types: Set<string>; styles: Set<string>; keys: Set<string> };

let workDir: string;
let known: Known;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-skill-"));
  const usage = folio().stderr;
  const commands = new Set([...usage.matchAll(/\bfolio ([a-z]+)/g)].map((m) => m[1]!));
  const flags = new Set([...usage.matchAll(/(--[a-z-]+)/g)].map((m) => m[1]!));
  // describe: component lines, a blank line, the slide layout lines, a blank line, the install check line.
  const [componentPart = "", layoutPart = ""] = folio("describe").stdout.split("\n\n");
  const components = new Set(componentPart.split("\n").map((line) => line.split(" ")[0]!));
  const layouts = new Set(layoutPart.split("\n").slice(1).map((line) => line.split(":")[0]!));
  // doctor prints one line per shipped style, passed or failed: "... style <name>: ...".
  const doctor = folio("doctor");
  const styles = new Set([...(doctor.stdout + doctor.stderr).matchAll(/\bstyle ([a-z0-9-]+):/g)].map((m) => m[1]!));
  // A source with an unknown type and an unknown key: the errors list the known types and keys.
  const probe = join(workDir, "probe.md");
  writeFileSync(probe, "---\ntype: no-such-type\nno-such-key: x\n---\n\n# Probe\n");
  const errors = folio("build", probe).stderr;
  const list = (pattern: RegExp) => new Set((pattern.exec(errors)?.[1] ?? "").split(", ").filter((word) => word !== ""));
  known = { commands, flags, components, layouts, types: list(/known: ([a-z, -]+)\)/), styles, keys: list(/allowed: ([a-z, -]+)\)/) };
  for (const [what, set] of Object.entries(known)) expect(set.size, `no ${what} read from the command`).toBeGreaterThan(0);
}, SETUP_TIMEOUT_MS);

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

/** Every name in a skill file's code that the command does not know, as "kind: name". */
function unknownNames(markdown: string): string[] {
  const { fences, spans } = codeParts(markdown);
  const code = [...fences, ...spans].join("\n");
  const unknown: string[] = [];
  for (const [, command] of code.matchAll(/\bfolio ([a-z]+)/g)) if (!known.commands.has(command!)) unknown.push(`command: folio ${command}`);
  for (const [flag] of code.matchAll(/(?<![\w-])--[a-z][a-z-]*/g)) if (!known.flags.has(flag)) unknown.push(`flag: ${flag}`);
  for (const [, name] of code.matchAll(/\bfolio describe ([a-z][a-z0-9-]*)/g)) if (!known.components.has(name!)) unknown.push(`component: ${name}`);
  for (const [, name] of code.matchAll(/layout="([^"]+)"/g)) if (!known.layouts.has(name!)) unknown.push(`slide layout: ${name}`);
  // A one-word code span names a component, a slide layout, a document type, a style or a front matter key.
  const words = new Set([...known.components, ...known.layouts, ...known.types, ...known.styles, ...known.keys]);
  for (const span of spans) if (/^[a-z][a-z0-9-]*$/.test(span) && !words.has(span)) unknown.push(`word: ${span}`);
  // A front matter block names only known keys, a known type and a known style.
  for (const fence of fences.filter((body) => body.startsWith("---\n"))) {
    for (const [, key, value] of fence.matchAll(/^([a-z-]+): *(.*)$/gm)) {
      if (!known.keys.has(key!)) unknown.push(`front matter key: ${key}`);
      if (key === "type" && !known.types.has(value!)) unknown.push(`document type: ${value}`);
      if (key === "style" && !known.styles.has(value!)) unknown.push(`style: ${value}`);
    }
  }
  return unknown;
}

describe("the folio skill", () => {
  test("SKILL.md exists, with the name folio and a description", () => {
    const skill = readFileSync(join(skillDir, "SKILL.md"), "utf8");
    expect(skill).toMatch(/^---\nname: folio\ndescription: \S.*\n---\n/);
  });

  test("every skill file names only commands, flags and names that the command knows", () => {
    for (const { name, text } of skillFiles()) expect(unknownNames(text), name).toEqual([]);
  });

  test("the check finds a made-up command, flag, component, slide layout and word", () => {
    const planted = ["`folio render x.md --watch`", "`folio describe pie-chart`", '`::slide{layout="hero"}`', "`pie-chart`"].join("\n");
    expect(unknownNames(planted)).toEqual(["command: folio render", "flag: --watch", "component: pie-chart", "slide layout: hero", "word: pie-chart"]);
  });

  test(
    "the front matter in SKILL.md builds",
    () => {
      const { fences } = codeParts(readFileSync(join(skillDir, "SKILL.md"), "utf8"));
      const frontMatter = fences.find((body) => body.startsWith("---\n"));
      expect(frontMatter).toBeDefined();
      const source = join(workDir, "front-matter.md");
      writeFileSync(source, `${frontMatter}\n# Clinic waiting times\n\nThe median wait fell from 27 to 19 minutes.\n`);
      const run = folio("build", source);
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
    },
    BUILD_TIMEOUT_MS,
  );
});
