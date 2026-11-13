// Ticket #20, acceptance criterion 4: the build time with and without the
// contents step. Builds the contents fixture as it is (contents list: two or
// more prints) and with its contents block removed (one print), RUNS times
// each, one after the other, and prints the median wall time of each.
// Run: heavy -- bun scripts/time-contents-step.ts [runs]
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DEFAULT_RUNS = 5;
const runs = Number(process.argv[2] ?? DEFAULT_RUNS);
const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixture = join(import.meta.dir, "..", "tests", "fixtures", "contents", "survey.md");

const work = mkdtempSync(join(tmpdir(), "folio-time-"));
try {
  const withContents = join(work, "with-contents.md");
  const withoutContents = join(work, "without-contents.md");
  copyFileSync(fixture, withContents);
  writeFileSync(withoutContents, readFileSync(fixture, "utf8").replace(/^```contents\n[\s\S]*?^```\n/m, ""));

  const median = (source: string): number => {
    const times: number[] = [];
    for (let i = 0; i < runs; i++) {
      const start = performance.now();
      const run = Bun.spawnSync(["bun", cli, "build", source], { stdout: "pipe", stderr: "pipe" });
      times.push(performance.now() - start);
      if (run.exitCode !== 0) throw new Error(`build failed: ${run.stderr.toString()}`);
    }
    times.sort((a, b) => a - b);
    return times[Math.floor(times.length / 2)] ?? 0;
  };

  // One build first, so that a cold start does not count against either side.
  median(withoutContents);
  const without = median(withoutContents);
  const withList = median(withContents);
  console.log(`runs per side: ${runs}`);
  console.log(`without contents step: ${without.toFixed(0)} ms (median)`);
  console.log(`with contents step:    ${withList.toFixed(0)} ms (median)`);
  console.log(`contents step cost:    ${(withList - without).toFixed(0)} ms`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
