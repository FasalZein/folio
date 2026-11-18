// D60, D97: `folio doctor` checks the install and prints the fix for what is missing.
// T1: the command runs as a subprocess with a made PATH, a made Chrome folder or a
// copy of the install with a font file removed; the test inspects only its exit code and output.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const repoRoot = join(import.meta.dir, "..");
const cli = join(repoRoot, "src", "cli.ts");
// One doctor run starts Chrome once; under host load that can take seconds.
const DOCTOR_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load
const FIX_CHROME = "bunx playwright install --only-shell chromium";

let workDir: string;

beforeAll(() => {
  // The real path: on macOS the temp folder is under a /var link, and the command prints the real one.
  workDir = realpathSync(mkdtempSync(join(tmpdir(), "folio-doctor-")));
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

/**
 * A bin folder that holds bun and, when given, a `folio` link to that command
 * file: the whole PATH of a run, so the owner's own PATH cannot change the result.
 */
function binFolder(name: string, folioFile?: string): string {
  const bin = join(workDir, name);
  mkdirSync(bin);
  symlinkSync(process.execPath, join(bin, "bun"));
  if (folioFile !== undefined) symlinkSync(folioFile, join(bin, "folio"));
  return bin;
}

function doctor(command: string, env: Record<string, string>) {
  const run = Bun.spawnSync([process.execPath, command, "doctor"], { cwd: workDir, env: { HOME: process.env.HOME ?? "", ...env }, stdout: "pipe", stderr: "pipe" });
  return { exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
}

function lines(text: string): string[] {
  return text.split("\n").filter((line) => line !== "");
}

/** The font files the shipped Gulf style names, from its style file. */
function gulfFontFiles(): string[] {
  const style = JSON.parse(readFileSync(join(repoRoot, "styles", "gulf", "style.json"), "utf8")) as { fonts: { file: string }[] };
  return style.fonts.map((font) => font.file);
}

test(
  "on a complete install it prints one passing line per check and exits 0",
  () => {
    const run = doctor(cli, { PATH: binFolder("complete", cli) });
    expect(run.stderr).toBe("");
    expect(run.exitCode).toBe(0);
    const printed = lines(run.stdout);
    // Three checks: the folio command, Chrome, and the one shipped style's fonts.
    expect(printed).toHaveLength(3);
    for (const line of printed) expect(line).toStartWith("ok: ");
    expect(printed[0]).toContain("folio");
    expect(printed[1]).toContain("Chrome");
    expect(printed[2]).toContain("gulf");
  },
  DOCTOR_TIMEOUT_MS,
);

test(
  "with no folio command on PATH it exits 1 and prints the step that puts it there",
  () => {
    const run = doctor(cli, { PATH: binFolder("no-folio") });
    expect(run.exitCode).toBe(1);
    const failed = lines(run.stderr);
    expect(failed).toHaveLength(1);
    expect(failed[0]).toStartWith("folio: ");
    // `bun link` in the install folder puts folio in ~/.bun/bin (checked in a temp HOME).
    // Everything after "run: " is one command to paste.
    expect(failed[0]).toEndWith(`run: cd '${repoRoot}' && bun link`);
    expect(lines(run.stdout)).toHaveLength(2);
  },
  DOCTOR_TIMEOUT_MS,
);

test(
  "with a folio command on PATH that fails it exits 1 and names the command, its exit code and its first error line",
  () => {
    // A stand-in folio that fails as a broken install would: an error on stderr and exit 3.
    const broken = join(workDir, "broken-folio");
    writeFileSync(broken, "#!/bin/sh\necho 'error: Cannot find module playwright' >&2\necho 'second line' >&2\nexit 3\n", { mode: 0o755 });
    const bin = binFolder("broken", broken);
    const run = doctor(cli, { PATH: bin });
    expect(run.exitCode).toBe(1);
    const failed = lines(run.stderr);
    expect(failed).toHaveLength(1);
    expect(failed[0]).toStartWith(`folio: the folio command at ${join(bin, "folio")} does not run (exit 3: error: Cannot find module playwright); `);
    expect(failed[0]).toEndWith(`run: cd '${repoRoot}' && bun link`);
    expect(lines(run.stdout)).toHaveLength(2);
  },
  DOCTOR_TIMEOUT_MS,
);

test(
  "with Chrome missing it exits 1 and prints the install command",
  () => {
    const emptyBrowsers = join(workDir, "no-browsers");
    mkdirSync(emptyBrowsers);
    const run = doctor(cli, { PATH: binFolder("no-chrome", cli), PLAYWRIGHT_BROWSERS_PATH: emptyBrowsers });
    expect(run.exitCode).toBe(1);
    const failed = lines(run.stderr);
    expect(failed).toHaveLength(1);
    expect(failed[0]).toStartWith("folio: ");
    expect(failed[0]).toContain("Chrome");
    // Run in the install folder, so bunx uses the pinned playwright and not the latest.
    expect(failed[0]).toEndWith(`run: cd '${repoRoot}' && ${FIX_CHROME}`);
    expect(lines(run.stdout)).toHaveLength(2);
  },
  DOCTOR_TIMEOUT_MS,
);

test(
  "with a style font file missing it exits 1 and names the file and how to restore it",
  () => {
    // A copy of the install, so the test removes a font file without touching the repository.
    const install = join(workDir, "install");
    cpSync(join(repoRoot, "src"), join(install, "src"), { recursive: true });
    cpSync(join(repoRoot, "styles"), join(install, "styles"), { recursive: true });
    cpSync(join(repoRoot, "package.json"), join(install, "package.json"));
    symlinkSync(join(repoRoot, "node_modules"), join(install, "node_modules"));
    const removed = gulfFontFiles()[0]!;
    rmSync(join(install, "styles", "gulf", removed));
    const copyCli = join(install, "src", "cli.ts");

    const run = doctor(copyCli, { PATH: binFolder("no-font", copyCli) });
    expect(run.exitCode).toBe(1);
    const failed = lines(run.stderr);
    expect(failed).toHaveLength(1);
    expect(failed[0]).toStartWith("folio: ");
    expect(failed[0]).toContain("gulf");
    expect(failed[0]).toEndWith(`restore it: git -C '${install}' checkout -- 'styles/gulf/${removed}'`);
    expect(lines(run.stdout)).toHaveLength(2);
  },
  DOCTOR_TIMEOUT_MS,
);

test("the usage text and folio describe name doctor", () => {
  const usage = Bun.spawnSync([process.execPath, cli], { stdout: "pipe", stderr: "pipe" });
  expect(usage.stderr.toString()).toContain("folio doctor");
  const described = Bun.spawnSync([process.execPath, cli, "describe"], { stdout: "pipe", stderr: "pipe" });
  expect(described.exitCode).toBe(0);
  expect(described.stdout.toString()).toContain("folio doctor");
});

test("doctor takes no argument and no --style", () => {
  for (const args of [["doctor", "gulf"], ["doctor", "--style", "gulf"]]) {
    const run = Bun.spawnSync([process.execPath, cli, ...args], { stdout: "pipe", stderr: "pipe" });
    expect(run.exitCode).toBe(2);
    expect(run.stderr.toString()).toStartWith("usage: folio build <source.md>");
  }
});
