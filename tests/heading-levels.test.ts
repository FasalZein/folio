// Ticket #88 (styles/gulf/DESIGN.md, "Heading levels (#88)"): each heading
// level below the title has its own look, a step down from the level above.
// T1: `folio build` runs as a subprocess; the test reads only the page images.
import { test } from "bun:test";
import { expectReferenceImages } from "./reference-image";

const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load

test(
  "levels 2, 3 and 4 to 6 each draw in their own look and match the stored reference images (T5)",
  () => {
    expectReferenceImages("report/heading-levels", "heading-levels");
  },
  BUILD_TIMEOUT_MS,
);
