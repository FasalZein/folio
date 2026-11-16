// The CRAP score of every function in the named files (the cleaner gate).
// Run: heavy -- bun scripts/crap.ts <file>...
// Prints one line per function: score, complexity, statement coverage, place
// and name, with OVER on each function whose score is above the gate. Exit 0:
// no function over the gate. Exit 1: at least one. Exit 2: no file, an
// argument that is not a file (a folder), or a step failed (the test run, the
// coverage report or the complexity count). Stopped with SIGINT or SIGTERM, it
// stops the step that runs, deletes its temp folder and exits 130 or 143.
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
// Node runs folio's Bun-flavoured TypeScript only with five workarounds:
// --experimental-transform-types (a parameter property in src/data-file.ts),
// a resolver for relative imports with no file extension, a stand-in for
// import.meta.dir (Bun only) in src/style.ts and src/sample.ts, rewritten at the same length so
// that coverage offsets still match the file on disk, and the ES module build
// of opentype.js: its "main" is a UMD file whose named exports Node cannot
// see, so `import { parse }` in src/text-fit.ts fails there (Bun reads it),
// and a stand-in for the two Bun globals that src/doctor.ts calls (Bun.which,
// Bun.spawnSync): without it `folio doctor` stops with "Bun is not defined"
// and tests/skill.test.ts fails its setup.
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
// lizard's function spans in TypeScript are rough. lizard can also lose its
// place in a file (a backtick in a regular expression, a template nested in a
// template) and skip the functions after it: the script warns on stderr for
// each file where a `function` declaration has no lizard row (see
// hiddenFunctions).
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, mkdirSync } from "node:fs";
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
import { spawnSync } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { delimiter, join } from "node:path";
// Only what src/doctor.ts uses: the first executable on PATH, and a run's exit code, timeout and output.
globalThis.Bun ??= {
  which(name) {
    for (const dir of (process.env.PATH ?? "").split(delimiter)) {
      try {
        accessSync(join(dir, name), constants.X_OK);
        return join(dir, name);
      } catch {}
    }
    return null;
  },
  spawnSync(command, options = {}) {
    const io = (kind) => (kind === "pipe" ? "pipe" : "ignore");
    const run = spawnSync(command[0], command.slice(1), { cwd: options.cwd, env: options.env, timeout: options.timeout, stdio: ["ignore", io(options.stdout ?? "pipe"), io(options.stderr ?? "pipe")] });
    const empty = Buffer.alloc(0);
    return { exitCode: run.status, exitedDueToTimeout: run.error?.code === "ETIMEDOUT", stdout: run.stdout ?? empty, stderr: run.stderr ?? empty };
  },
};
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
/** The whole output of the last coverage test run, kept after the run (reports/ is not in git): a failure names its test there. */
const TEST_LOG = join(root, "reports", "crap", "test-run.log");
const USAGE = "usage: bun scripts/crap.ts <file>...";
/** Exit code for each stop signal: 128 plus the signal number, as a shell reports it. */
const STOP_EXIT = { SIGINT: 130, SIGTERM: 143 } as const;
/**
 * Time a stopped step gets to end before the script kills its process group.
 * Measured (#75 round 3): SIGINT to a `bun test` group with a Chrome page open
 * ended it in 19 to 31 ms (8 runs, load average 5). The margin covers a
 * loaded host, where one test start took several seconds.
 */
const STOP_GRACE_MS = 5_000;

/** The step that runs now, so a stop signal can stop it. */
let running: Bun.Subprocess | undefined;
/** The exit code of the stop signal that came in, once one has. */
let stopExit: number | undefined;

function fail(message: string): never {
  console.error(`crap: ${message}`);
  process.exit(2);
}

/** A word in single quotes for sh, so a space, a quote or $ in a path stays one word. */
const shellWord = (word: string) => "'" + word.replaceAll("'", "'\\''") + "'";

/**
 * Runs one step and returns its output. The step runs in its own process
 * group, so a stop signal reaches every process under it (the test run starts
 * a folio build per test); none is left writing to the temp folder.
 */
async function run(command: string[], env?: Record<string, string>, log?: string): Promise<string> {
  let child: Bun.Subprocess<"ignore", "pipe", "pipe">;
  try {
    child = Bun.spawn(command, { cwd: root, env: { ...process.env, ...env }, stdin: "ignore", stdout: "pipe", stderr: "pipe", detached: true });
  } catch (error) {
    fail(`${command[0]} could not start: ${error instanceof Error ? error.message : String(error)}`);
  }
  running = child;
  const [stdout, stderr, exitCode] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  running = undefined;
  // Stopped: the step ended because of the signal, which is not a failure to report.
  if (stopExit !== undefined) process.exit(stopExit);
  const out = stdout + stderr;
  if (log !== undefined) {
    mkdirSync(join(log, ".."), { recursive: true });
    writeFileSync(log, out);
  }
  const whole = log === undefined ? "" : `\nwhole output: ${log}`;
  if (exitCode !== 0) fail(`${command.slice(0, 3).join(" ")} ... exited ${exitCode}:\n${out.split("\n").slice(-30).join("\n")}${whole}`);
  return out;
}

/** Sends a signal to a step's process group; a step that has ended has no group, which is not an error. */
function signalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}

/**
 * Stops the running step's whole process group; run() then exits with the
 * signal's code, and the exit handler deletes the temp folder. The group gets
 * SIGINT, not SIGTERM: while a test holds a Chrome browser, Playwright's
 * SIGTERM handler only closes the browser and the test run goes on, but its
 * SIGINT handler closes the browser and exits. A group still running after
 * STOP_GRACE_MS gets SIGKILL.
 */
function stop(signal: keyof typeof STOP_EXIT): void {
  stopExit = STOP_EXIT[signal];
  if (running === undefined) process.exit(stopExit);
  const pid = running.pid;
  signalGroup(pid, "SIGINT");
  setTimeout(() => signalGroup(pid, "SIGKILL"), STOP_GRACE_MS).unref();
}

/** Runs the test set with Node coverage on folio's code and returns istanbul JSON. */
async function measureCoverage(work: string): Promise<Coverage> {
  const bin = join(work, "bin");
  mkdirSync(bin);
  const hooks = join(work, "hooks.mjs");
  writeFileSync(hooks, HOOKS);
  const shim = join(bin, "bun");
  writeFileSync(
    shim,
    `#!/bin/sh
case "$1" in
  ${shellWord(root)}/src/*.ts|${shellWord(root)}/scripts/*.ts) exec node --no-warnings --experimental-transform-types --enable-source-maps --import ${shellWord(hooks)} "$@" ;;
  *) exec ${shellWord(process.execPath)} "$@" ;;
esac
`,
    { mode: 0o755 },
  );
  const tests = await run([process.execPath, "test", "--timeout", String(TEST_TIMEOUT_MS)], { NODE_V8_COVERAGE: join(work, "v8"), PATH: `${bin}:${process.env.PATH}` }, TEST_LOG);
  console.error(tests.match(/^ *\d+ pass\n *\d+ fail$/m)?.[0].replace(/\s+/g, " ").trim() ?? "test counts not found");
  // The V8 coverage of a whole test run is hundreds of megabytes: c8 runs out of Node's default heap on it.
  await run([process.execPath, "x", C8, "report", "--all", "--temp-directory", join(work, "v8"), "--reports-dir", join(work, "c8"), "--reporter=json", "--include", "src/**", "--include", "scripts/**"], { NODE_OPTIONS: `--max-old-space-size=${C8_HEAP_MB}` });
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
async function lizardRows(files: string[]): Promise<LizardRow[]> {
  const csv = await run(["uvx", "--quiet", "--from", LIZARD, "lizard", "--csv", ...files]);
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

/** A named `function` declaration at the start of a line. */
const DECLARATION = /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\b\s*\*?\s*([A-Za-z_$][\w$]*)/;

/**
 * The named `function` declarations of one file that lizard does not list at
 * their line: lizard lost its place before them (a backtick in a regular
 * expression, a template nested in a template, and on this tree also a type
 * predicate or a generic signature), so its rows for the file are wrong or
 * missing. Limits: arrow functions and methods are not checked, so a file that
 * loses only those is not caught; a declaration line inside a multi-line
 * template string is checked too and can warn with no fault.
 */
function hiddenFunctions(path: string, rows: LizardRow[]): { name: string; line: number }[] {
  const lines = readFileSync(resolve(root, path), "utf8").split("\n");
  return lines.flatMap((text, index) => {
    const name = DECLARATION.exec(text)?.[1];
    const line = index + 1;
    return name === undefined || rows.some((r) => r.name === name && r.start === line) ? [] : [{ name, line }];
  });
}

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
if (args.length === 0) fail(USAGE);
const missing = args.find((f) => !existsSync(resolve(f)));
if (missing !== undefined) fail(`no such file: ${missing}`);
const notFile = args.find((f) => !statSync(resolve(f)).isFile());
if (notFile !== undefined) fail(`not a file: ${notFile}\n${USAGE}`);
const files = args.map((f) => relative(root, resolve(f)));

const work = mkdtempSync(join(tmpdir(), "folio-crap-"));
// The coverage run writes hundreds of megabytes here: delete it on every exit, failures included.
process.on("exit", () => rmSync(work, { recursive: true, force: true }));
// A stop signal ends the process with no exit event unless it is handled: stop the step, then exit.
for (const signal of Object.keys(STOP_EXIT) as (keyof typeof STOP_EXIT)[]) process.on(signal, () => stop(signal));
// lizard first: it takes seconds, the coverage run minutes.
const rows = await lizardRows(files);
for (const file of files) {
  const hidden = hiddenFunctions(file, rows.filter((r) => r.file === file)).map((h) => `${h.name} (line ${h.line})`);
  if (hidden.length > 0) console.error(`crap: warning: lizard lost its place in ${file}: it lists no function ${hidden.join(", ")}; the scores of this file can be wrong or missing`);
}
const coverage = await measureCoverage(work);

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
