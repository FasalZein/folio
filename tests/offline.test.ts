// A build loads nothing from outside the page: no network request, no local
// file (D58: a missing image fails the build; ticket #17: the HTML file is
// self-contained). T1: `folio build` runs as a subprocess; a local listener
// records every request it receives.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const plain = readFileSync(join(import.meta.dir, "fixtures", "plain.md"), "utf8");
const BUILD_TIMEOUT_MS = 60_000;

let workDir: string;
let listener: ReturnType<typeof Bun.serve>;
const received: string[] = [];

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-offline-"));
  // Port 0: the system picks a free port.
  listener = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      received.push(request.url);
      return new Response("not an image");
    },
  });
});
afterAll(() => {
  listener.stop(true);
  rmSync(workDir, { recursive: true, force: true });
});

/** Writes plain.md with the extra Markdown appended and builds it; the listener keeps running meanwhile. */
async function buildWith(name: string, markdown: string) {
  const source = join(workDir, `${name}.md`);
  writeFileSync(source, `${plain}\n${markdown}\n`);
  const run = Bun.spawn(["bun", cli, "build", source], { stdout: "pipe", stderr: "pipe" });
  const [exitCode, stderr] = await Promise.all([run.exited, new Response(run.stderr).text()]);
  return { exitCode, stderr };
}

test(
  "an image from a network address fails the build, names the address, and sends no request",
  async () => {
    const address = `http://127.0.0.1:${listener.port}/pixel.png`;

    const run = await buildWith("network-image", `![tracker](${address})`);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain(address);
    expect(received).toEqual([]);
    expect(existsSync(join(workDir, "network-image"))).toBe(false);
  },
  BUILD_TIMEOUT_MS,
);

test(
  "an image from a local path fails the build and names the path",
  async () => {
    const run = await buildWith("local-image", "![local](missing-picture.png)");

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain("missing-picture.png");
    expect(existsSync(join(workDir, "local-image"))).toBe(false);
  },
  BUILD_TIMEOUT_MS,
);
