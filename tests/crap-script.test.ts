// The CRAP script is a repository script (scripts/crap.ts). A run on the real
// tree takes many minutes, because it runs the whole test set under coverage.
// So these tests copy the script into a small repository in a temp folder
// (src/ from tests/fixtures/crap-script, and one or two small tests), run it
// there as a subprocess, and inspect only the exit code, the output and the
// temp folders. The real tree's test set never runs inside them.
import { afterEach, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const fixtures = join(import.meta.dir, "fixtures", "crap-script");
/** One run of the small repository: lizard and c8 through uvx and bun x, then its own tests under Node coverage. */
const RUN_TIMEOUT_MS = 120_000;

/** Runs every file in src/ through `bun`, which the script's shim sends to Node with coverage. */
const RUN_EVERY_SOURCE = `import { expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
const src = join(import.meta.dir, "..", "src");
test("every source file runs", () => {
  for (const file of readdirSync(src)) expect(Bun.spawnSync(["bun", join(src, file)]).exitCode).toBe(0);
});
`;

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempFolder(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  made.push(dir);
  return dir;
}

/** A small repository in a temp folder: scripts/crap.ts, the fixture sources in src/, and the given test files. */
function smallRepository(prefix: string, tests: Record<string, string>): string {
  const dir = tempFolder(prefix);
  mkdirSync(join(dir, "scripts"));
  cpSync(join(root, "scripts", "crap.ts"), join(dir, "scripts", "crap.ts"));
  cpSync(fixtures, join(dir, "src"), { recursive: true });
  mkdirSync(join(dir, "tests"));
  for (const [name, text] of Object.entries(tests)) writeFileSync(join(dir, "tests", name), text);
  return dir;
}

function crap(dir: string, args: string[], env: Record<string, string> = {}) {
  return Bun.spawn(["bun", join(dir, "scripts", "crap.ts"), ...args], { cwd: dir, env: { ...process.env, ...env }, stdout: "pipe", stderr: "pipe" });
}

async function crapResult(dir: string, args: string[]) {
  const run = crap(dir, args);
  const [stdout, stderr, exitCode] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text(), run.exited]);
  return { exitCode, stdout, stderr };
}

async function waitFor(path: string, limitMs: number): Promise<void> {
  const until = Date.now() + limitMs;
  while (!existsSync(path)) {
    if (Date.now() > until) throw new Error(`${path} did not appear within ${limitMs} ms`);
    await Bun.sleep(100);
  }
}

describe("CRAP script", () => {
  test("a folder argument exits 2 with a usage line", async () => {
    const dir = smallRepository("folio-crap-repo-", { "run.test.ts": RUN_EVERY_SOURCE });
    const run = await crapResult(dir, ["src"]);
    expect(run.exitCode).toBe(2);
    expect(run.stderr).toContain("usage: bun scripts/crap.ts <file>...");
    expect(run.stdout).toBe("");
  });

  // The coverage shim is a shell script that names the checkout path: a space in it once broke the shim.
  test(
    "a checkout path with a space scores a clean file, with no lizard warning",
    async () => {
      const dir = smallRepository("folio crap repo ", { "run.test.ts": RUN_EVERY_SOURCE });
      const run = await crapResult(dir, ["src/plain.ts"]);
      expect(run.stderr).not.toContain("lizard");
      expect(run.exitCode).toBe(0);
      // clamp: complexity 3, every statement run, so CRAP = 3² × (1 − 1)³ + 3 = 3.
      expect(run.stdout).toContain("CRAP gate 6: 1 functions, 0 over the gate");
      expect(run.stdout).toMatch(/^ +3\.00 +3 +100\.0% +src\/plain\.ts:2 +clamp$/m);
    },
    RUN_TIMEOUT_MS,
  );

  test(
    "a file where lizard loses its place prints a warning naming the file and the function it hid",
    async () => {
      const dir = smallRepository("folio-crap-repo-", { "run.test.ts": RUN_EVERY_SOURCE });
      const run = await crapResult(dir, ["src/nested-template.ts", "src/regex-backtick.ts", "src/plain.ts"]);
      expect(run.stderr).toContain("crap: warning: lizard lost its place in src/nested-template.ts: it lists no function nestedAfter (line 6)");
      expect(run.stderr).toContain("crap: warning: lizard lost its place in src/regex-backtick.ts: it lists no function regexAfter (line 6)");
      expect(run.stderr).not.toContain("src/plain.ts");
    },
    RUN_TIMEOUT_MS,
  );

  test(
    "a failed test run exits 2 and keeps its whole output in a log file that names the failing test",
    async () => {
      const failing = `import { expect, test } from "bun:test";
test("the named failure", () => expect(1).toBe(2));
`;
      const dir = smallRepository("folio-crap-repo-", { "fail.test.ts": failing });
      const run = await crapResult(dir, ["src/plain.ts"]);
      // The script names its root by its real path (/private/var/... on macOS, not /var/...).
      const log = join(realpathSync(dir), "reports", "crap", "test-run.log");
      expect(run.exitCode).toBe(2);
      expect(run.stderr).toContain(`whole output: ${log}`);
      expect(readFileSync(log, "utf8")).toContain("(fail) the named failure");
    },
    RUN_TIMEOUT_MS,
  );

  test(
    "a run stopped with SIGTERM during the coverage run leaves no temp folder and stops the test run",
    async () => {
      const marks = tempFolder("folio-crap-marks-");
      const temp = tempFolder("folio-crap-tmp-");
      // The small repository's test takes a few seconds: the script is stopped while it runs.
      const slowTest = `import { test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
test("slow", async () => {
  writeFileSync(join(${JSON.stringify(marks)}, "started"), "");
  await Bun.sleep(3000);
  writeFileSync(join(${JSON.stringify(marks)}, "finished"), "");
});
`;
      const dir = smallRepository("folio-crap-repo-", { "slow.test.ts": slowTest });
      const run = crap(dir, ["src/plain.ts"], { TMPDIR: temp });
      await waitFor(join(marks, "started"), RUN_TIMEOUT_MS / 2);
      expect(readdirSync(temp).filter((name) => name.startsWith("folio-crap-"))).toHaveLength(1);
      run.kill("SIGTERM");
      expect(await run.exited).not.toBe(0);
      expect(readdirSync(temp).filter((name) => name.startsWith("folio-crap-"))).toEqual([]);
      // The slow test would write its second mark 3 s after the first: a stopped test run never does.
      await Bun.sleep(5000);
      expect(existsSync(join(marks, "finished"))).toBe(false);
      expect(readdirSync(temp).filter((name) => name.startsWith("folio-crap-"))).toEqual([]);
    },
    RUN_TIMEOUT_MS,
  );
});
