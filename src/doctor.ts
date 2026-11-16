import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { chromium } from "playwright";
import { FolioError } from "./errors";
import { loadStyle, missingFontFiles, shippedStyleNames } from "./style";

// D60, D97: `folio doctor` checks that folio can build here: the folio command,
// the Chrome build that the pinned Playwright needs, and each shipped style's
// font files. One line per check; a failed check names the step that fixes it.

/** The folder of this install: the one that holds package.json, src/ and styles/. */
// import.meta.dirname, not import.meta.dir: Node has it too, so scripts/crap.ts needs no stand-in.
const INSTALL = join(import.meta.dirname, "..");

// Through require, not a JSON import: Node refuses a JSON import without an import
// attribute, and scripts/crap.ts runs the command under Node.
const { version: playwrightVersion } = createRequire(import.meta.url)("playwright/package.json") as { version: string };

/** A hung folio on PATH must not hang doctor, the skill's first step. */
const FOLIO_RUN_TIMEOUT_MS = 30_000;

/** A shell word in single quotes, so a space, a glob, a quote, $ or a backtick in it is safe to paste. */
// The escape is a plain string, not a template inside the template: lizard (scripts/crap.ts) loses its place on one.
const shellQuote = (word: string): string => `'${word.replaceAll("'", "'\\''")}'`;

/** The result of one check: the line it prints, and whether the check passed. */
export type CheckResult = { passed: boolean; line: string };

const pass = (line: string): CheckResult => ({ passed: true, line });
const fail = (line: string): CheckResult => ({ passed: false, line });

/** Every check, in the order it prints. */
export async function doctor(): Promise<CheckResult[]> {
  return [folioCommand(), await chrome(), ...shippedStyleNames().map(styleFonts)];
}

/** The folio command is on PATH and runs from a folder outside the install. */
function folioCommand(): CheckResult {
  // `bun link` in the install folder links the package bin into ~/.bun/bin.
  const fix = `bun link puts folio in ~/.bun/bin, which must be on PATH; run: cd ${shellQuote(INSTALL)} && bun link`;
  const found = Bun.which("folio");
  if (found === null) return fail(`no folio command on PATH; ${fix}`);
  const problem = folioRunProblem(found);
  return problem === undefined ? pass(`ok: folio command on PATH: ${found}`) : fail(`${problem}; ${fix}`);
}

/** Why the folio command at found does not run `folio describe` from a folder outside the install, or undefined when it does. */
function folioRunProblem(found: string): string | undefined {
  const run = Bun.spawnSync([found, "describe"], { cwd: tmpdir(), stdout: "ignore", stderr: "pipe", timeout: FOLIO_RUN_TIMEOUT_MS });
  if (run.exitedDueToTimeout) return `the folio command at ${found} did not finish \`folio describe\` in ${FOLIO_RUN_TIMEOUT_MS / 1000} s`;
  if (run.exitCode !== 0) {
    const reason = run.stderr.toString().split("\n")[0] ?? "";
    return `the folio command at ${found} does not run (exit ${run.exitCode}: ${reason})`;
  }
  return undefined;
}

/** The Chrome build that the pinned Playwright version needs starts. */
async function chrome(): Promise<CheckResult> {
  const what = `Chrome for Playwright ${playwrightVersion}`;
  try {
    const browser = await chromium.launch();
    const chromeVersion = browser.version();
    await browser.close();
    return pass(`ok: ${what} starts (Chrome ${chromeVersion})`);
  } catch (error) {
    const message = (error as Error).message;
    // Run in the install folder, so bunx uses the pinned playwright and not the latest one.
    if (message.includes("Executable doesn't exist")) return fail(`${what} is not installed; run: cd ${shellQuote(INSTALL)} && bunx playwright install --only-shell chromium`);
    return fail(`${what} does not start: ${message.split("\n")[0]}`);
  }
}

/** Every font file that a shipped style names is present and loads. */
function styleFonts(name: string): CheckResult {
  const missing = missingFontFiles(name).map((path) => relative(INSTALL, path));
  if (missing.length > 0) {
    // Quoted: a variable font file name such as HankenGrotesk[wght].ttf is a glob in the shell.
    const paths = missing.map(shellQuote).join(" ");
    return fail(`style ${name}: font file missing: ${missing.join(", ")}; restore it: git -C ${shellQuote(INSTALL)} checkout -- ${paths}`);
  }
  try {
    const style = loadStyle(name);
    return pass(`ok: style ${name}: ${style.fonts.length} font files present`);
  } catch (error) {
    if (!(error instanceof FolioError)) throw error;
    return fail(`style ${name}: ${error.message}`);
  }
}
