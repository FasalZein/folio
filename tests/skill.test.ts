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
const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load
// The setup runs four command subprocesses, one of them a Chrome launch (doctor);
// bun's 5 s hook default failed under host load.
const SETUP_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load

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

/** The text in code: each fenced block, the tag of each fence (also of a fence inside an outer example fence), and each inline code span. */
function codeParts(markdown: string): { fences: string[]; tags: string[]; spans: string[] } {
  const fences: string[] = [];
  const tags: string[] = [];
  const rest = markdown.replace(/^(`{3,})([^\n]*)\n([\s\S]*?)^\1\s*$/gm, (_all, _fence: string, info: string, body: string) => {
    fences.push(body);
    tags.push(info.trim().split(/\s/)[0] ?? "");
    for (const [, inner] of body.matchAll(/^\s*`{3,}([^\s`]+)/gm)) tags.push(inner!);
    return "";
  });
  const spans = [...rest.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]!);
  return { fences, tags: tags.filter((tag) => tag !== ""), spans };
}

/** Fence tags that name a code language, not a component: the forms a skill file uses to show a source or a shell line. */
const LANGUAGE_TAGS = new Set(["yaml", "json", "markdown", "md", "sh", "bash", "text"]);

type Known = { program: Set<string>; commands: Set<string>; flags: Set<string>; components: Set<string>; layouts: Set<string>; regions: Set<string>; types: Set<string>; styles: Set<string>; keys: Set<string> };

let workDir: string;
let known: Known;
/** A document type that the command knows but does not build yet, as the build names it. */
let unbuiltType: string | undefined;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-skill-"));
  const usage = folio().stderr;
  const commands = new Set([...usage.matchAll(/\bfolio ([a-z]+)/g)].map((m) => m[1]!));
  // The command's own name, as the usage text starts: "usage: folio ...".
  const program = new Set([/^usage: ([a-z]+) /.exec(usage)?.[1] ?? ""].filter((name) => name !== ""));
  const flags = new Set([...usage.matchAll(/(--[a-z-]+)/g)].map((m) => m[1]!));
  // describe: component lines, a blank line, the slide layout lines, a blank line, the install check line.
  const [componentPart = "", layoutPart = ""] = folio("describe").stdout.split("\n\n");
  const components = new Set(componentPart.split("\n").map((line) => line.split(" ")[0]!));
  const [layoutHeader = "", ...layoutLines] = layoutPart.split("\n");
  const layouts = new Set(layoutLines.map((line) => line.split(":")[0]!));
  // Each layout line ends "regions: <region> (required|optional), ...". The header line
  // names the block that every layout takes, the speaker notes: ":::<name> block".
  const regionNames = layoutLines.flatMap((line) => [...(line.split("regions: ")[1] ?? "").matchAll(/([a-z][a-z0-9-]*) \(/g)].map((m) => m[1]!));
  const regions = new Set([...regionNames, ...[...layoutHeader.matchAll(/:::([a-z][a-z0-9-]*) block/g)].map((m) => m[1]!)]);
  // doctor prints one line per shipped style, passed or failed: "... style <name>: ...".
  const doctor = folio("doctor");
  const styles = new Set([...(doctor.stdout + doctor.stderr).matchAll(/\bstyle ([a-z0-9-]+):/g)].map((m) => m[1]!));
  // A source with an unknown type and an unknown key: the errors list the known types and keys.
  // The skill may name only built types, because a source with any other type fails the build.
  const probe = join(workDir, "probe.md");
  writeFileSync(probe, "---\ntype: no-such-type\nno-such-key: x\n---\n\n# Probe\n");
  const errors = folio("build", probe).stderr;
  const list = (pattern: RegExp) => new Set((pattern.exec(errors)?.[1] ?? "").split(", ").filter((word) => word !== ""));
  const knownTypes = list(/known: ([a-z, -]+)\)/);
  // A known type that is not built fails with "is not built yet (built: <types>)": probe the known types
  // until one names the built list. With every known type built, the built list is the known list.
  let builtTypes = knownTypes;
  for (const type of knownTypes) {
    writeFileSync(probe, `---\ntype: ${type}\n---\n\n# Probe\n`);
    const built = /not built yet \(built: ([a-z, -]+)\)/.exec(folio("build", probe).stderr)?.[1];
    if (built === undefined) continue;
    unbuiltType = type;
    builtTypes = new Set(built.split(", "));
    break;
  }
  known = { program, commands, flags, components, layouts, regions, types: builtTypes, styles, keys: list(/allowed: ([a-z, -]+)\)/) };
  for (const [what, set] of Object.entries(known)) expect(set.size, `no ${what} read from the command`).toBeGreaterThan(0);
}, SETUP_TIMEOUT_MS);

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

/** Every name in a skill file's code that the command does not know, as "kind: name". */
function unknownNames(markdown: string): string[] {
  const { fences, tags, spans } = codeParts(markdown);
  const code = [...fences, ...spans].join("\n");
  const unknown: string[] = [];
  for (const tag of tags) if (!LANGUAGE_TAGS.has(tag) && !known.components.has(tag)) unknown.push(`fence tag: ${tag}`);
  // A ::: block names a component or a slide region; ::slide opens a deck slide.
  for (const [, name] of code.matchAll(/^\s*:{2,}([a-z][a-z0-9-]*)/gm)) if (name !== "slide" && !known.components.has(name!) && !known.regions.has(name!)) unknown.push(`block: ${name}`);
  for (const [, command] of code.matchAll(/\bfolio ([a-z]+)/g)) if (!known.commands.has(command!)) unknown.push(`command: folio ${command}`);
  for (const [flag] of code.matchAll(/(?<![\w-])--[a-z][a-z-]*/g)) if (!known.flags.has(flag)) unknown.push(`flag: ${flag}`);
  for (const [, name] of code.matchAll(/\bfolio describe ([a-z][a-z0-9-]*)/g)) if (!known.components.has(name!)) unknown.push(`component: ${name}`);
  for (const [, name] of code.matchAll(/layout="([^"]+)"/g)) if (!known.layouts.has(name!)) unknown.push(`slide layout: ${name}`);
  // A one-word code span names a component, a slide layout, a document type, a style or a front matter key.
  const words = new Set([...known.program, ...known.components, ...known.layouts, ...known.types, ...known.styles, ...known.keys]);
  for (const span of spans) if (/^[a-z][a-z0-9-]*$/.test(span) && !words.has(span)) unknown.push(`word: ${span}`);
  // A front matter block names only known keys, a known type and a known style.
  // Only the lines between the opening "---" and the next "---" are front matter; the body below may hold fenced YAML.
  for (const fence of fences.filter((body) => body.startsWith("---\n"))) {
    const frontMatter = fence.slice(4).split(/^---\s*$/m)[0]!;
    for (const [, key, value] of frontMatter.matchAll(/^([a-z-]+): *(.*)$/gm)) {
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

  test("the check finds a made-up component in a fence tag and in a ::: block, also inside an outer example fence", () => {
    const planted = ["```pie-chart", "items: []", "```", "", "````markdown", ":::sidebar{side=\"left\"}", "Words.", ":::", "```donut", "```", "````"].join("\n");
    expect(unknownNames(planted).sort()).toEqual(["block: sidebar", "fence tag: donut", "fence tag: pie-chart"]);
  });

  test("the check passes the shipped sample deck and sheet, shown inside an example fence", () => {
    for (const sample of ["deck.md", "sheet.md"]) {
      const source = readFileSync(join(root, "samples", sample), "utf8");
      expect(unknownNames(`\`\`\`\`markdown\n${source}\`\`\`\`\n`), sample).toEqual([]);
    }
  });

  test("the check passes the speaker notes block that `folio describe` names", () => {
    expect(unknownNames(["```markdown", ":::notes", "Welcome the board.", ":::", "```"].join("\n"))).toEqual([]);
  });

  test("the check finds a document type that the command knows but does not build", () => {
    // unbuiltType is read from the command in the setup; it is undefined only when every known type is built.
    expect(unbuiltType, "every known document type is built: this case needs a new probe").toBeDefined();
    const planted = ["```yaml", "---", `type: ${unbuiltType}`, "---", "```", `\`${unbuiltType}\``].join("\n");
    expect(unknownNames(planted).sort()).toEqual([`document type: ${unbuiltType}`, `word: ${unbuiltType}`]);
  });

  test("the check finds a made-up type, style and key in a front matter block", () => {
    const planted = ["```yaml", "---", "type: memo", "style: neon", "theme: x", "---", "```"].join("\n");
    expect(unknownNames(planted).sort()).toEqual(["document type: memo", "front matter key: theme", "style: neon"]);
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
