// Ticket #17 (D8, D59): every build also writes one self-contained HTML file
// beside the PDF. T1: `folio build` runs as a subprocess; the test reads only
// the written file, and opens it in Chrome from disk with the network off.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixture = join(import.meta.dir, "fixtures", "html-output", "notice.md");
const gulfStyle = JSON.parse(readFileSync(join(import.meta.dir, "..", "styles", "gulf", "style.json"), "utf8"));

const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load

// The tests compile without the DOM library; this is the part of the page's
// globals they use inside page.evaluate (as src/page-images.ts does).
type Box = { left: number; width: number };
type FontFace = { family: string; status: string };
type BrowserGlobals = {
  document: {
    documentElement: unknown;
    body: { getBoundingClientRect(): Box };
    fonts: Iterable<FontFace> & { ready: Promise<unknown>; check(font: string): boolean };
  };
  getComputedStyle(element: unknown): { fontFamily: string; backgroundColor: string };
};

let workDir: string;
let htmlPath: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-html-"));
  const source = join(workDir, "notice.md");
  copyFileSync(fixture, source);
  const run = Bun.spawnSync(["bun", cli, "build", source], { stdout: "pipe", stderr: "pipe" });
  expect(run.stderr.toString()).toBe("");
  expect(run.exitCode).toBe(0);
  htmlPath = join(workDir, "notice", "notice.html");
}, BUILD_TIMEOUT_MS);

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

/** The link targets an author wrote in a Markdown source: [text](url). */
function authorLinks(source: string): Set<string> {
  return new Set([...source.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1] ?? ""));
}

/**
 * Every reference in an HTML file that would make it depend on another file
 * or a network address. Allowed: data: URLs (the inlined fonts), "#id" links
 * inside the file, and an <a href> whose target the author wrote as a link in
 * the source. Such a link is content: the browser loads it only when a reader
 * follows it, and the build does not invent it. Everything else is a hit:
 * src, href, url(...), @import, and any http:, https: or // address.
 */
function outsideReferences(html: string, allowedLinks: Set<string>): string[] {
  const hits: string[] = [];
  // Base64 data can hold "//"; a data: URL is part of the file, so drop its payload first.
  let rest = html.replace(/data:[\w/+.-]+;base64,[A-Za-z0-9+/=]+/g, "data:");
  rest = rest.replace(/<(\w+)\b([^>]*)>/g, (tag, name: string, attributes: string) => {
    for (const m of attributes.matchAll(/\b(src|href|srcset|poster|action|data)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
      const value = m[3] ?? m[4] ?? m[5] ?? "";
      const inFile = value.startsWith("#") || value.startsWith("data:");
      const authorLink = name.toLowerCase() === "a" && m[1]?.toLowerCase() === "href" && allowedLinks.has(value);
      if (!inFile && !authorLink) hits.push(`<${name} ${m[1]}="${value}">`);
    }
    // The tag is checked; its attributes do not take part in the address scan below.
    return `<${name}>`;
  });
  for (const m of rest.matchAll(/url\(\s*["']?([^"')]*)/gi)) if (!m[1]?.startsWith("data:")) hits.push(m[0]);
  for (const m of rest.matchAll(/@import\b[^;]*/gi)) hits.push(m[0]);
  for (const m of rest.matchAll(/(https?:|\/\/)\S*/gi)) hits.push(m[0]);
  return hits;
}

describe("folio build writes a self-contained HTML file", () => {
  test("the HTML file sits beside the PDF and has no links to outside files or network addresses", () => {
    expect(existsSync(join(workDir, "notice", "notice.pdf"))).toBe(true);
    const html = readFileSync(htmlPath, "utf8");
    const links = authorLinks(readFileSync(fixture, "utf8"));
    expect(links).toEqual(new Set(["https://harbour-board.example/winter-schedule"]));
    // The author's link is in the file, as a link.
    expect(html).toContain('href="https://harbour-board.example/winter-schedule"');
    expect(outsideReferences(html, links)).toEqual([]);
  });

  test("the scan finds a reference the build must never write", () => {
    const links = authorLinks("[board](https://harbour-board.example/winter-schedule)");
    const bad = [
      '<img src="logo.png">',
      '<link href="https://fonts.example/a.css">',
      "<style>@font-face { src: url(fonts/a.ttf); }</style>",
      '<style>@import "b.css";</style>',
      "<script>fetch('//cdn.example/x')</script>",
      '<a href="https://elsewhere.example/">x</a>',
    ];
    for (const html of bad) expect(outsideReferences(html, links).length, html).toBeGreaterThan(0);
  });

  test("opened from disk with the network off, it shows the text in the style's font", async () => {
    const family: string = gulfStyle.roles.body.family;
    const browser = await chromium.launch();
    try {
      const context = await browser.newContext({ offline: true });
      const fileUrl = pathToFileURL(htmlPath).href;
      const requests: string[] = [];
      context.on("request", (request) => requests.push(request.url()));
      // Block every request but the file itself, so a missed reference cannot load.
      await context.route("**/*", (route) => (route.request().url() === fileUrl ? route.continue() : route.abort()));
      const page = await context.newPage();
      await page.goto(fileUrl, { waitUntil: "load" });
      await page.evaluate(async () => {
        await (globalThis as unknown as BrowserGlobals).document.fonts.ready;
      });

      expect(requests).toEqual([fileUrl]);
      await expect(page.getByText("Each keeper lights the lantern at dusk").isVisible()).resolves.toBe(true);
      await expect(page.getByRole("heading", { name: "Harbour Lantern Notice" }).isVisible()).resolves.toBe(true);

      const body = page.getByText("The oil boat calls on the first Monday");
      const computed = await body.evaluate((el) => (globalThis as unknown as BrowserGlobals).getComputedStyle(el).fontFamily);
      expect(computed.split(",")[0]?.trim().replace(/^"|"$/g, "")).toBe(family);
      const fonts = await page.evaluate((name) => {
        const { document } = globalThis as unknown as BrowserGlobals;
        const status = [...document.fonts].filter((face) => face.family.replace(/^"|"$/g, "") === name).map((face) => face.status);
        return { status, ready: document.fonts.check(`16px "${name}"`) };
      }, family);
      expect(fonts.status).toContain("loaded");
      expect(fonts.ready).toBe(true);
    } finally {
      await browser.close();
    }
  }, BUILD_TIMEOUT_MS);

  test("on screen the page sits as a paper column on a ground; in print it does not", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
      await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "load" });
      const look = () =>
        page.evaluate(() => {
          const { document, getComputedStyle } = globalThis as unknown as BrowserGlobals;
          const body = document.body.getBoundingClientRect();
          return { ground: getComputedStyle(document.documentElement).backgroundColor, paper: getComputedStyle(document.body).backgroundColor, left: body.left, width: body.width };
        });
      const screen = await look();
      expect(screen.ground).not.toBe(screen.paper);
      // The column is narrower than the window and centred in it.
      expect(screen.width).toBeLessThan(1400);
      expect(Math.abs(screen.left - (1400 - screen.width - screen.left))).toBeLessThan(2);

      await page.emulateMedia({ media: "print" });
      const print = await look();
      expect(print.left).toBe(0);
      expect(print.paper).not.toBe(screen.paper);
    } finally {
      await browser.close();
    }
  }, BUILD_TIMEOUT_MS);
});
