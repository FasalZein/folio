// The CRAP score of every function in the named files (the cleaner gate).
// Run: heavy -- bun scripts/crap.ts <file>...
// Prints one line per function: score, complexity, statement coverage, place
// and name, with OVER on each function whose score is above the gate. Exit 0:
// no function over the gate. Exit 1: at least one. Exit 2: no file, or a step
// failed (the test run, the coverage report or the complexity count).
//
// CRAP = comp² × (1 − cov/100)³ + comp, where comp is the cyclomatic
// complexity and cov the share of the function's statements that the test set
// runs. Method: pipeline 3 of the cleaner (complexity from lizard joined to
// istanbul statement coverage), because the tests run `folio build` as a
// separate process (T1) and `bun test --coverage` sees none of src/.
//
// How the coverage is taken: `bun test` runs with a `bun` shim first on PATH.
// The shim runs every src/ or scripts/ TypeScript file under Node with V8
// coverage (NODE_V8_COVERAGE) and sends every other call to the real bun.
// Node runs folio's Bun-flavoured TypeScript only with four workarounds:
// --experimental-transform-types (a parameter property in src/data-file.ts),
// a resolver for relative imports with no file extension, a stand-in for
// import.meta.dir (Bun only) in src/style.ts and src/sample.ts, rewritten at the same length so
// that coverage offsets still match the file on disk, and the ES module build
// of opentype.js: its "main" is a UMD file whose named exports Node cannot
// see, so `import { parse }` in src/text-fit.ts fails there (Bun reads it).
//
// Tools fetched on demand, pinned, not dependencies of the package:
// c8 through `bun x` (the Bun install age gate applies) turns the V8 coverage
// into istanbul JSON; lizard through `uvx` counts the complexity.
//
// Functions passed to the Chrome page (page.evaluate, $eval, $$eval, ...,
// and measureInChrome of src/chrome-measure.ts) run
// in Chrome, where Node coverage cannot see them: they print as not measured
// and have no score. Limits: the coverage is per statement, not per branch (a
// one-line `if (...) throw` counts as covered when the line runs), and
// lizard's function spans in TypeScript are rough.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";

const GATE = 6;
const C8 = "c8@10.1.3";
const LIZARD = "lizard==1.24.1";
/** Per-test limit for the coverage run: the CLI starts slower under Node with coverage than under Bun. */
const TEST_TIMEOUT_MS = 60_000;
/** Node heap for the c8 report, in megabytes. */
const C8_HEAP_MB = 8192;

/** Node module hooks for folio's TypeScript; the shim loads them with --import. */
const HOOKS = `
import { register } from "node:module";
register("data:text/javascript," + encodeURIComponent(${JSON.stringify(`
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
export async function resolve(specifier, context, next) {
  if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.startsWith("file:")) {
    for (const suffix of ["", ".ts", "/index.ts"]) {
      const url = new URL(specifier + suffix, context.parentURL);
      if (existsSync(fileURLToPath(url)) && (suffix !== "" || /\\.[cm]?[jt]s$|\\.json$/.test(specifier))) return next(url.href, context);
    }
  }
  if (specifier === "opentype.js") return next("opentype.js/dist/opentype.mjs", context);
  return next(specifier, context);
}
const STAND_INS = {
  "/src/style.ts": ['const SHIPPED_STYLES = join(import.meta.dir, "..", "styles");', 'const SHIPPED_STYLES=join(import.meta.dirname,"..","styles");'],
  "/src/sample.ts": ['const SAMPLES = join(import.meta.dir, "..", "samples");', 'const SAMPLES=join(import.meta.dirname,"..","samples");'],
};
export async function load(url, context, next) {
  const result = await next(url, context);
  const file = Object.keys(STAND_INS).find((suffix) => url.endsWith(suffix));
  if (file === undefined) return result;
  const text = String(result.source);
  const [before, after] = STAND_INS[file];
  if (before.length !== after.length || !text.includes(before)) throw new Error("scripts/crap.ts: the " + file.slice(1) + " stand-in for import.meta.dir no longer matches");
  return { ...result, source: text.replace(before, after) };
}`)}));
`;

type Coverage = Record<string, { statementMap: Record<string, { start: { line: number } }>; s: Record<string, number> }>;
type LizardRow = { file: string; name: string; ccn: number; start: number; end: number };
type Scored = LizardRow & { chrome: boolean; cov?: number; crap?: number; loaded: boolean };

const root = resolve(import.meta.dir, "..");

function fail(message: string): never {
  console.error(`crap: ${message}`);
  process.exit(2);
}

function run(command: string[], env?: Record<string, string>): string {
  let result: Bun.SyncSubprocess<"pipe", "pipe">;
  try {
    result = Bun.spawnSync(command, { cwd: root, env: { ...process.env, ...env }, stdout: "pipe", stderr: "pipe" });
  } catch (error) {
    fail(`${command[0]} could not start: ${error instanceof Error ? error.message : String(error)}`);
  }
  const out = result.stdout.toString() + result.stderr.toString();
  if (result.exitCode !== 0) fail(`${command.slice(0, 3).join(" ")} ... exited ${result.exitCode}:\n${out.split("\n").slice(-30).join("\n")}`);
  return out;
}

/** Runs the test set with Node coverage on folio's code and returns istanbul JSON. */
function measureCoverage(work: string): Coverage {
  const bin = join(work, "bin");
  mkdirSync(bin);
  const hooks = join(work, "hooks.mjs");
  writeFileSync(hooks, HOOKS);
  const shim = join(bin, "bun");
  writeFileSync(
    shim,
    `#!/bin/sh
case "$1" in
  ${root}/src/*.ts|${root}/scripts/*.ts) exec node --no-warnings --experimental-transform-types --enable-source-maps --import "${hooks}" "$@" ;;
  *) exec "${process.execPath}" "$@" ;;
esac
`,
    { mode: 0o755 },
  );
  const tests = run([process.execPath, "test", "--timeout", String(TEST_TIMEOUT_MS)], { NODE_V8_COVERAGE: join(work, "v8"), PATH: `${bin}:${process.env.PATH}` });
  console.error(tests.match(/^ *\d+ pass\n *\d+ fail$/m)?.[0].replace(/\s+/g, " ").trim() ?? "test counts not found");
  // The V8 coverage of a whole test run is hundreds of megabytes: c8 runs out of Node's default heap on it.
  run([process.execPath, "x", C8, "report", "--all", "--temp-directory", join(work, "v8"), "--reports-dir", join(work, "c8"), "--reporter=json", "--include", "src/**", "--include", "scripts/**"], { NODE_OPTIONS: `--max-old-space-size=${C8_HEAP_MB}` });
  return JSON.parse(readFileSync(join(work, "c8", "coverage-final.json"), "utf8")) as Coverage;
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (const ch of line) {
    if (ch === '"') quoted = !quoted;
    else if (ch === "," && !quoted) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

/** lizard --csv columns: NLOC,CCN,token,PARAM,length,location,file,function,long_name,start,end */
function lizardRows(files: string[]): LizardRow[] {
  const csv = run(["uvx", "--quiet", "--from", LIZARD, "lizard", "--csv", ...files]);
  return csv
    .split("\n")
    .filter((line) => /^\d/.test(line))
    .map(parseCsvLine)
    .map((r) => ({ file: r[6]!, name: r[7]!, ccn: Number(r[1]), start: Number(r[9]), end: Number(r[10]) }));
}

/** Methods whose function argument Playwright runs inside the Chrome page, and the measuring helper that passes its function on. */
const CHROME_CALL = /\.(?:\$\$?eval|evaluate|evaluateHandle|evaluateAll|waitForFunction|addInitScript)\s*\(|\bmeasureInChrome\s*\(/g;

/** Index of the parenthesis that closes the one at `open`, skipping strings, templates and comments. */
function closingParen(text: string, open: number): number {
  const stack: string[] = [];
  for (let i = open; i < text.length; i++) {
    const ch = text[i]!;
    const top = stack.at(-1);
    if (top === "`") {
      if (ch === "\\") i++;
      else if (ch === "`") stack.pop();
      else if (ch === "$" && text[i + 1] === "{") stack.push("${"), i++;
    } else if (ch === "'" || ch === '"') {
      const end = text.slice(i + 1).search(ch === "'" ? /(?<!\\)'/ : /(?<!\\)"/);
      i += end + 1;
    } else if (ch === "/" && text[i + 1] === "/") i = text.indexOf("\n", i);
    else if (ch === "/" && text[i + 1] === "*") i = text.indexOf("*/", i) + 1;
    else if (ch === "`" || ch === "(" || ch === "{" || ch === "[") stack.push(ch);
    else if (ch === ")" || ch === "}" || ch === "]") {
      stack.pop();
      if (stack.length === 0) return i;
    }
  }
  return text.length - 1;
}

const lineAt = (text: string, offset: number) => text.slice(0, offset).split("\n").length;

/**
 * Marks the lizard rows of one file that run in Chrome: every function that
 * starts inside the arguments of a CHROME_CALL, and a named function passed
 * there by name. lizard gives lines, not columns: on the line of the call, a
 * function that starts before the parenthesis encloses the call, and lizard
 * lists enclosing functions after the ones inside them.
 */
function markChrome(path: string, rows: LizardRow[]): Set<LizardRow> {
  const text = readFileSync(resolve(root, path), "utf8");
  const chrome = new Set<LizardRow>();
  for (const match of text.matchAll(CHROME_CALL)) {
    const open = match.index + match[0].length - 1;
    const openLine = lineAt(text, open);
    const closeLine = lineAt(text, closingParen(text, open));
    const before = text.slice(text.lastIndexOf("\n", open) + 1, open);
    const enclosing = (before.match(/=>|\bfunction\b/g) ?? []).length;
    const onOpenLine = rows.filter((r) => r.start === openLine);
    onOpenLine.slice(0, onOpenLine.length - enclosing).forEach((r) => chrome.add(r));
    rows.filter((r) => r.start > openLine && r.start <= closeLine).forEach((r) => chrome.add(r));
    const byName = /^\s*([A-Za-z_$][\w$]*)\s*[,)]/.exec(text.slice(open + 1))?.[1];
    rows.filter((r) => r.name === byName).forEach((r) => chrome.add(r));
  }
  return chrome;
}

function score(row: LizardRow, coverage: Coverage, chrome: boolean): Scored {
  const fc = coverage[resolve(root, row.file)];
  if (chrome) return { ...row, chrome, loaded: fc !== undefined };
  let total = 0;
  let hit = 0;
  for (const [id, loc] of Object.entries(fc?.statementMap ?? {})) {
    if (loc.start.line < row.start || loc.start.line > row.end) continue;
    total++;
    if ((fc!.s[id] ?? 0) > 0) hit++;
  }
  const cov = fc === undefined ? 0 : total === 0 ? 100 : (100 * hit) / total;
  return { ...row, chrome, cov, loaded: fc !== undefined, crap: row.ccn ** 2 * (1 - cov / 100) ** 3 + row.ccn };
}

const args = process.argv.slice(2);
if (args.length === 0) fail("usage: bun scripts/crap.ts <file>...");
const missing = args.find((f) => !existsSync(resolve(f)));
if (missing !== undefined) fail(`no such file: ${missing}`);
const files = args.map((f) => relative(root, resolve(f)));

const work = mkdtempSync(join(tmpdir(), "folio-crap-"));
// The coverage run writes hundreds of megabytes here: delete it on every exit, failures included.
process.on("exit", () => rmSync(work, { recursive: true, force: true }));
// lizard first: it takes seconds, the coverage run minutes.
const rows = lizardRows(files);
const coverage = measureCoverage(work);

const scored = files.flatMap((file) => {
  const own = rows.filter((r) => r.file === file);
  const chrome = markChrome(file, own);
  return own.map((r) => score(r, coverage, chrome.has(r)));
});
const measured = scored.filter((x) => !x.chrome).sort((a, b) => b.crap! - a.crap!);
const notMeasured = scored.filter((x) => x.chrome);
const over = measured.filter((x) => x.crap! > GATE);

console.log(`CRAP gate ${GATE}: ${scored.length} functions, ${over.length} over the gate, ${notMeasured.length} not measured (run in Chrome)`);
console.log("        score  ccn  coverage  function");
for (const x of measured) {
  const mark = x.crap! > GATE ? "OVER" : "    ";
  const note = x.loaded ? "" : "  (file not loaded by the tests)";
  console.log(`${mark} ${x.crap!.toFixed(2).padStart(8)}  ${String(x.ccn).padStart(3)}  ${x.cov!.toFixed(1).padStart(7)}%  ${x.file}:${x.start}  ${x.name}${note}`);
}
for (const x of notMeasured) {
  console.log(`     ${"-".padStart(8)}  ${String(x.ccn).padStart(3)}  ${"-".padStart(8)}  ${x.file}:${x.start}  ${x.name}  (not measured: runs in Chrome)`);
}
process.exit(over.length > 0 ? 1 : 0);
