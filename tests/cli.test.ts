// The command line: arguments that do not match the usage text print it and exit with code 2.
// T1: the command runs as a subprocess; the test inspects only its exit code and output.
import { expect, test } from "bun:test";
import { join } from "node:path";

const repoRoot = join(import.meta.dir, "..");
const cli = join(repoRoot, "src", "cli.ts");
const plain = join(repoRoot, "tests", "fixtures", "plain.md");

function folio(...args: string[]) {
  const run = Bun.spawnSync(["bun", cli, ...args], { stdout: "pipe", stderr: "pipe" });
  return { exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
}

const misuses: [string, string[]][] = [
  ["no command", []],
  ["an unknown command", ["frobnicate"]],
  ["build with no source", ["build"]],
  ["build with a second source", ["build", plain, plain]],
  ["describe with a second component", ["describe", "callout", "stat-row"]],
  ["describe with --style", ["describe", "--style", "gulf"]],
  ["an unknown option", ["build", plain, "--colour", "red"]],
  ["--style with no value", ["build", plain, "--style"]],
];

for (const [what, args] of misuses) {
  test(`${what} prints the usage and exits with code 2, building nothing`, () => {
    const run = folio(...args);
    expect(run.exitCode).toBe(2);
    expect(run.stdout).toBe("");
    expect(run.stderr).toStartWith("usage: folio build <source.md>");
    expect(run.stderr).toContain("folio describe [<component>]");
  });
}
