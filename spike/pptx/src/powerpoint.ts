// Drive Microsoft PowerPoint on macOS through osascript (folio #6 spike): open each .pptx, record
// what PowerPoint holds per slide, save it as PDF, close it without saving. PowerPoint is left as
// found: quit at the end only when it was not running before; other open presentations stay open.
// Usage: bun src/powerpoint.ts [--out dir] [file.pptx ...]   (default: out/*.pptx into out/powerpoint)
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";

export const POWERPOINT_APP = "/Applications/Microsoft PowerPoint.app";
// PowerPoint is sandboxed: it reads and writes its own container without a file access prompt.
const SANDBOX_TMP = join(homedir(), "Library/Containers/com.microsoft.Powerpoint/Data/tmp");
// One file opens and saves in a few seconds; a dialog nobody answers (Automation consent, licence,
// sign-in, repair prompt) blocks the script, so stop after about two minutes.
const OSASCRIPT_TIMEOUT_MS = 120_000;
const QUIT_TIMEOUT_MS = 30_000;

/** What PowerPoint holds on one slide after it opened the file. */
export interface PptSlide { shapes: number; tables: number; charts: number; groups: number }
export interface PptFile { pptx: string; pdf: string; slides: PptSlide[] }
export type PptRun =
  | { ok: true; version: string; wasRunning: boolean; files: PptFile[] }
  | { ok: false; reason: string };

// argv: input .pptx, output .pdf (both POSIX paths inside the sandbox folder).
// Returns one "shapes tables charts groups" item per slide, joined by ";".
const CONVERT = `on run argv
  set inPath to item 1 of argv
  set outPath to item 2 of argv
  tell application "Microsoft PowerPoint"
    open (POSIX file inPath)
    -- open returns before the presentation is ready; wait for it by its full path (the owner may
    -- have another file of the same name open)
    set pres to missing value
    repeat 120 times
      try
        repeat with k from 1 to count of presentations
          if full name of presentation k is inPath then set pres to presentation k
        end repeat
      end try
      if pres is not missing value then exit repeat
      delay 0.5
    end repeat
    if pres is missing value then error "PowerPoint did not open " & inPath
    set slideInfo to {}
    -- index loops: "repeat with s in slides of pres" made the shape loop stall (PowerPoint 16.115)
    repeat with i from 1 to count of slides of pres
      set s to slide i of pres
      set nTables to 0
      set nCharts to 0
      set nGroups to 0
      repeat with n from 1 to count of shapes of s
        set sh to shape n of s
        set shapeKind to shape type of sh
        if shapeKind is shape type chart then set nCharts to nCharts + 1
        if shapeKind is shape type group then set nGroups to nGroups + 1
        -- not "has table": on a placeholder it stalls the script (seen with PowerPoint 16.115)
        if shapeKind is shape type table then set nTables to nTables + 1
      end repeat
      set end of slideInfo to ((count of shapes of s) as text) & " " & nTables & " " & nCharts & " " & nGroups
    end repeat
    save pres in (POSIX file outPath) as save as PDF
    close pres saving no
  end tell
  set AppleScript's text item delimiters to ";"
  return slideInfo as text
end run`;

const osascript = (args: string[], timeout: number) => {
  const r = Bun.spawnSync(["osascript", ...args], { stdout: "pipe", stderr: "pipe", timeout });
  return { ok: r.exitCode === 0, out: r.stdout.toString().trim(), err: r.exitCode === null ? `osascript timed out after ${timeout / 1000} s` : r.stderr.toString().trim() };
};
const isRunning = () => osascript(["-e", 'application "Microsoft PowerPoint" is running'], QUIT_TIMEOUT_MS).out === "true";

/** Why PowerPoint cannot be driven on this machine, or null when it can be tried. */
export function powerpointUnavailable(): string | null {
  if (process.platform !== "darwin") return `not macOS (${process.platform})`;
  if (!existsSync(POWERPOINT_APP)) return `Microsoft PowerPoint is not installed at ${POWERPOINT_APP}`;
  return null;
}

/** Save each .pptx as `<outDir>/<name>.pdf` through PowerPoint. */
export async function powerpointPdfs(pptxs: string[], outDir: string): Promise<PptRun> {
  const unavailable = powerpointUnavailable();
  if (unavailable) return { ok: false, reason: unavailable };
  await mkdir(outDir, { recursive: true });
  await mkdir(SANDBOX_TMP, { recursive: true });
  const work = await mkdtemp(join(SANDBOX_TMP, "folio-spike-"));
  const wasRunning = isRunning();
  try {
    const files: PptFile[] = [];
    for (const pptx of pptxs) {
      const name = basename(pptx, ".pptx");
      const inPath = join(work, `${name}.pptx`), outPath = join(work, `${name}.pdf`);
      await copyFile(pptx, inPath);
      const r = osascript(["-e", CONVERT, inPath, outPath], OSASCRIPT_TIMEOUT_MS);
      if (!r.ok || !existsSync(outPath)) return { ok: false, reason: `${name}.pptx: ${r.err || "no PDF written"}` };
      const pdf = join(outDir, `${name}.pdf`);
      await copyFile(outPath, pdf);
      const slides = r.out.split(";").map((s) => { const [shapes, tables, charts, groups] = s.split(" ").map(Number); return { shapes: shapes!, tables: tables!, charts: charts!, groups: groups! }; });
      files.push({ pptx: resolve(pptx), pdf: resolve(pdf), slides });
    }
    const version = osascript(["-e", 'tell application "Microsoft PowerPoint" to get version'], QUIT_TIMEOUT_MS).out;
    return { ok: true, version, wasRunning, files };
  } finally {
    if (!wasRunning && isRunning()) osascript(["-e", 'tell application "Microsoft PowerPoint" to quit saving no'], QUIT_TIMEOUT_MS);
    await rm(work, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const args = Bun.argv.slice(2);
  const outAt = args.indexOf("--out");
  const outDir = outAt >= 0 ? args[outAt + 1]! : join("out", "powerpoint");
  const given = args.filter((a, i) => a.endsWith(".pptx") && (outAt < 0 || i !== outAt + 1));
  const pptxs = given.length ? given : (await readdir("out")).filter((f) => f.endsWith(".pptx")).sort().map((f) => join("out", f));
  if (!pptxs.length) throw new Error("no .pptx files: run bun run build first");
  const run = await powerpointPdfs(pptxs, outDir);
  if (!run.ok) { console.error(`PowerPoint not driven: ${run.reason}`); process.exit(1); }
  console.log(`Microsoft PowerPoint ${run.version} (${run.wasRunning ? "was running; left running" : "was not running; quit at the end"})`);
  for (const f of run.files) console.log(`${f.pdf}: ${f.slides.length} slides; per slide shapes/tables/charts/groups: ${f.slides.map((s) => `${s.shapes}/${s.tables}/${s.charts}/${s.groups}`).join(" ")}`);
}
