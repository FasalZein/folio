// A build loads nothing from outside the page: no network request, no local
// file (D58: a missing image fails the build; ticket #17: the HTML file is
// self-contained). src/offline-page.ts holds the request filter.
//
// This test runs at the module seam, not at the command seam (T1), on
// purpose: the source checks (src/source-addresses.ts) now reject every
// Markdown image and every link address that could make a request, and raw
// HTML is rejected too (D15). No allowed source can make a request any more,
// so a `folio build` test cannot reach the filter. The filter is a second
// guard, and this test protects it by loading HTML pages straight into
// headless Chrome with loadDocument. A local listener records every request
// it receives. The command seam keeps one assertion in tests/addresses.test.ts.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { chromium, type Browser } from "playwright";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BlockedRequestError, loadDocument } from "../src/offline-page";

const LOAD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load
// Chrome's local network access rule blocks a request from the page's
// made-up public address to 127.0.0.1 on its own, so the listener could
// never see a request, filter or not. The test browser turns that rule off,
// so that the filter is the only guard between the page and the listener.
const LISTENER_REACHABLE = ["--disable-features=LocalNetworkAccessChecks"];
// A 1 by 1 transparent PNG.
const PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

let browser: Browser;
let listener: ReturnType<typeof Bun.serve>;
const received: string[] = [];

beforeAll(async () => {
  browser = await chromium.launch({ args: LISTENER_REACHABLE });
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
beforeEach(() => {
  received.length = 0;
});
afterAll(async () => {
  listener.stop(true);
  await browser.close();
});

/** Loads the HTML with loadDocument in a new page; returns the error it threw, or undefined. */
async function load(html: string): Promise<unknown> {
  const page = await browser.newPage();
  try {
    await loadDocument(page, html);
    return undefined;
  } catch (error) {
    return error;
  } finally {
    await page.close();
  }
}

test(
  "a network image, a relative file path and a CSS url(...) are blocked, named in one error, and the listener gets no request",
  async () => {
    const networkImage = `http://127.0.0.1:${listener.port}/pixel.png`;
    const cssAddress = `http://127.0.0.1:${listener.port}/paper.png`;
    const html = `<!doctype html><html><head><style>body { background-image: url("${cssAddress}"); }</style></head>
<body><p>Lantern</p><img src="${networkImage}" alt="tracker"><img src="missing-picture.png" alt="local"></body></html>`;

    const error = await load(html);

    expect(error).toBeInstanceOf(BlockedRequestError);
    const message = (error as Error).message;
    expect(message).toContain(`"${networkImage}"`);
    expect(message).toContain('"missing-picture.png"');
    expect(message).toContain(`"${cssAddress}"`);
    expect(received).toEqual([]);
  },
  LOAD_TIMEOUT_MS,
);

test(
  "the HTML that folio builds from a bar chart source (#35, ECharts SVG) loads with no request",
  () => {
    const dir = mkdtempSync(join(tmpdir(), "folio-offline-chart-"));
    try {
      const fixtures = join(import.meta.dir, "fixtures", "bar-chart");
      for (const file of ["waits.md", "waits.yaml"]) copyFileSync(join(fixtures, file), join(dir, file));
      const run = Bun.spawnSync(["bun", join(import.meta.dir, "..", "src", "cli.ts"), "build", join(dir, "waits.md")], { stdout: "pipe", stderr: "pipe" });
      expect(run.stderr.toString()).toBe("");
      expect(run.exitCode).toBe(0);
      return load(readFileSync(join(dir, "waits", "waits.html"), "utf8")).then((error) => {
        expect(error).toBeUndefined();
        expect(received).toEqual([]);
      });
    } finally {
      // The build has finished; the load reads the HTML text, not the folder.
      rmSync(dir, { recursive: true, force: true });
    }
  },
  LOAD_TIMEOUT_MS * 2,
);

test(
  "a page that holds only data: URLs loads with no error",
  async () => {
    const html = `<!doctype html><html><head><style>body { background-image: url("${PIXEL}"); }</style></head>
<body><p>Lantern</p><img src="${PIXEL}" alt="pixel"></body></html>`;

    expect(await load(html)).toBeUndefined();
    expect(received).toEqual([]);
  },
  LOAD_TIMEOUT_MS,
);
