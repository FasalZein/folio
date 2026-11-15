import type { Page } from "playwright";
import { SOURCE_LINE_ATTRIBUTE } from "./source-marks";

// The measuring functions of src/fixed-pages.ts and src/contrast.ts run in
// Chrome, so they cannot close over module code. What they all need is
// written once here, as the kit, and built in Chrome beside each of them.

/** An element whose source line can be read; absent when no element was found. */
type Marked = { getAttribute(name: string): string | null } | null | undefined;

/** What every measuring function gets in Chrome. */
export type ChromeKit = {
  /** The nodeType of a DOM text node. */
  TEXT_NODE: number;
  /** CSS pixels in one millimetre. */
  PX_PER_MM: number;
  /** Sub-pixel rounding: a difference this small is not overflow or a misfit. */
  SUBPIXEL_PX: number;
  /** The source line an element is marked with (SOURCE_LINE_ATTRIBUTE), or undefined when it has none. */
  sourceLine(el: Marked): number | undefined;
};

/**
 * Runs measure in the loaded Chrome page with the kit and args (plain data),
 * and returns what it returns. measure must not use anything from outside
 * itself: it runs from its source text, as with page.evaluate.
 */
export function measureInChrome<A, R>(page: Page, measure: (kit: ChromeKit, args: A) => R | Promise<R>, args: A): Promise<R> {
  // Stryker disable all: this code runs in Chrome, which lacks Stryker's mutant switch.
  // The kit is written inside the evaluate call, so that scripts/crap.ts counts it as Chrome code.
  const measured = page.evaluate(
    `(${measure})((${(lineAttribute: string): ChromeKit => ({
      TEXT_NODE: 3,
      PX_PER_MM: 96 / 25.4,
      SUBPIXEL_PX: 0.5,
      sourceLine: (el) => {
        const line = Number(el?.getAttribute(lineAttribute));
        return Number.isInteger(line) && line > 0 ? line : undefined;
      },
    })})(${JSON.stringify(SOURCE_LINE_ATTRIBUTE)}), ${JSON.stringify(args)})`,
  );
  // Stryker restore all
  return measured as Promise<R>;
}
