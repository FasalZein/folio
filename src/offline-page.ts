import type { Page } from "playwright";
import { FolioError } from "./errors";

// A build loads nothing from outside its page (D58, ticket #17): no network
// request, which would leak from the owner's machine to any host a source
// names, and no local file, which would print as a broken image and leave the
// HTML file not self-contained. Only data: URLs load; Chrome does not report
// them as requests. Every other request is aborted and fails the build.

/** The page asked to load something from outside itself. */
export class BlockedRequestError extends FolioError {
  constructor(addresses: readonly string[]) {
    const list = [...new Set(addresses)].map((a) => `"${a}"`).join(", ");
    super(`the document asks to load ${list}: a build loads nothing from the network or from files, only what the document holds (data: URLs)`);
  }
}

// The document is served from this made-up address, so that a relative path
// such as "picture.png" becomes a request that the filter sees.
const DOCUMENT_ORIGIN = "http://folio-document.invalid";
const DOCUMENT_URL = `${DOCUMENT_ORIGIN}/`;

/**
 * Aborts every request of the page except data: URLs and the addresses that
 * allowed accepts (served by routes added after this call, which take
 * precedence). Returns a check that throws BlockedRequestError when a request
 * was blocked since.
 */
export async function blockRequests(page: Page, allowed: (url: string) => boolean): Promise<() => void> {
  const blocked: string[] = [];
  page.on("request", (request) => {
    const url = request.url();
    if (!url.startsWith("data:") && !allowed(url)) blocked.push(url.startsWith(DOCUMENT_URL) ? url.slice(DOCUMENT_URL.length) : url);
  });
  await page.route("**/*", (route) => route.abort("blockedbyclient"));
  return () => {
    if (blocked.length > 0) throw new BlockedRequestError(blocked);
  };
}

/**
 * Loads an HTML document into the page with every outside request blocked.
 * Throws BlockedRequestError when the document asked for one while loading;
 * returns the check to run again after later work on the page (printing).
 */
export async function loadDocument(page: Page, html: string): Promise<() => void> {
  const check = await blockRequests(page, (url) => url === DOCUMENT_URL);
  await page.route(DOCUMENT_URL, (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: html }));
  await page.goto(DOCUMENT_URL, { waitUntil: "load" });
  check();
  return check;
}
