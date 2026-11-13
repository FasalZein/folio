// The mutation score of one source file (StrykerJS, the hardener's tool).
// Run: heavy --slots 2 -- bun run mutate <src file> [<test file>...]
// (stryker.config.mjs runs 4 test commands at once: one heavy slot per two.)
//
// Stryker has no Bun test runner, so it uses its command runner: for every
// mutant it runs `bun test <test files>` in its sandbox copy of the
// repository, and a failing command kills the mutant. The tests start
// `folio build` by a path relative to the test file (T1), so the command runs
// the mutated src/ of the sandbox. The command runner has no per-test
// coverage: every mutant runs every named test file. The whole test set takes
// about 39 s, so name only the test files that reach the source file. With no
// test file named, the script uses tests/<name>.test.ts for src/<name>.ts.
// A mutant that survives here can still be killed by a test file not named.
//
// Incremental mode: a second run on the same file tests only the mutants
// whose code changed. Stryker diffs only the mutated file: with the command
// runner it sees one test with no file, so it reuses results after a test file
// changes. The result file (under reports/stryker-incremental/, not in git) is
// therefore named by a hash of the test command and of every file in src/,
// styles/ and tests/ except the mutated one: any change there starts a full
// run. Pass --force to test every mutant again.
//
// Prints Stryker's table, then one line: score, killed, survived, timed out,
// no coverage, errors. Exit 0: the run finished. Exit 2: bad arguments or
// Stryker failed.
import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { basename, join, relative, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
/** Folders whose files the tests read, besides the mutated file. */
const RUN_INPUTS = "{src,styles,tests}/**/*";
const HASH_CHARS = 12;
const STRYKER = join(root, "node_modules", "@stryker-mutator", "core", "bin", "stryker.js");
const REPORT = join(root, "reports", "mutation", "mutation.json");

type MutantStatus = "Killed" | "Survived" | "Timeout" | "NoCoverage" | "CompileError" | "RuntimeError" | "Ignored" | "Pending";
type Report = { files: Record<string, { mutants: { status: MutantStatus }[] }> };

function fail(message: string): never {
  console.error(`mutate: ${message}`);
  process.exit(2);
}

const args = process.argv.slice(2);
const force = args.includes("--force");
const [source, ...named] = args.filter((a) => a !== "--force");
if (source === undefined) fail("usage: bun run mutate <src file> [<test file>...] [--force]");
// A Stryker mutation range (src/a.ts:10-20) names a file too.
const sourceFile = relative(root, resolve(source.replace(/:[\d:-]+$/, "")));
if (!existsSync(join(root, sourceFile))) fail(`no such file: ${sourceFile}`);
const defaultTest = join("tests", basename(sourceFile).replace(/\.ts$/, ".test.ts"));
const tests = named.length > 0 ? named.map((t) => relative(root, resolve(t))) : [defaultTest];
const missing = tests.find((t) => !existsSync(join(root, t)));
if (missing !== undefined) fail(`no such test file: ${missing}${named.length === 0 ? " (name the test files that reach the source file)" : ""}`);

const command = `bun test ${tests.map((t) => `./${t}`).join(" ")}`;
console.error(`mutate: ${source} with: ${command}`);
const hash = createHash("sha256").update(command);
const inputs = [...new Bun.Glob(RUN_INPUTS).scanSync({ cwd: root })].filter((f) => f !== sourceFile).sort();
for (const file of inputs) hash.update(`\0${file}\0`).update(readFileSync(join(root, file)));
const incrementalFile = join("reports", "stryker-incremental", sourceFile, `${hash.digest("hex").slice(0, HASH_CHARS)}.json`);
const result = Bun.spawnSync(
  [
    "node",
    STRYKER,
    "run",
    "stryker.config.mjs",
    "--mutate",
    relative(root, resolve(source)),
    "--commandRunner.command",
    command,
    "--incrementalFile",
    incrementalFile,
    ...(force ? ["--force"] : []),
  ],
  { cwd: root, stdout: "inherit", stderr: "inherit" },
);
if (result.exitCode !== 0) fail(`stryker exited ${result.exitCode}`);

const report = JSON.parse(readFileSync(REPORT, "utf8")) as Report;
const count: Partial<Record<MutantStatus, number>> = {};
for (const file of Object.values(report.files)) for (const m of file.mutants) count[m.status] = (count[m.status] ?? 0) + 1;
const n = (s: MutantStatus) => count[s] ?? 0;
// Stryker's score: (killed + timed out) / (every mutant that is valid and not ignored).
const detected = n("Killed") + n("Timeout");
const valid = detected + n("Survived") + n("NoCoverage");
const score = valid === 0 ? "n/a" : `${((100 * detected) / valid).toFixed(2)}%`;
console.log(
  `mutation score ${score} for ${source}: ${n("Killed")} killed, ${n("Survived")} survived, ${n("Timeout")} timed out, ${n("NoCoverage")} no coverage, ${n("CompileError") + n("RuntimeError")} errors, ${n("Ignored")} ignored`,
);
