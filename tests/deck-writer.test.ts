// D76: a status or evidence colour is written into a slide as a fixed colour,
// named by its role; the writer looks the value up in the style. No other
// literal colour can reach a layout or slide part.
//
// This test runs at the module seam, not at the command seam (T1), on
// purpose: no source reaches a status or evidence colour through `folio
// build` yet. A deck region holds title and body text only; the callout and
// the diagram with an open item that will write one are later tickets. So the
// test drives the writer interface (src/deck-writer.ts) through its pptx-ts
// adapter, with the theme the PowerPoint renderer makes from the Harbour test
// style, and reads the written package. The command seam keeps the check that
// a built deck holds no other literal colour (tests/powerpoint.test.ts).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { themeFromStyle } from "../src/deck-pptx";
import type { DeckWriter, FixedColourRole, LayoutSpec } from "../src/deck-writer";
import { FolioError } from "../src/errors";
import { createPptxTsWriter } from "../src/pptx-ts-writer";
import { loadStyle } from "../src/style";

const harbourDir = join(import.meta.dir, "fixtures", "styles", "harbour");
const harbourRoles = (JSON.parse(readFileSync(join(harbourDir, "style.json"), "utf8")) as { roles: Record<string, unknown> }).roles;

const LAYOUT: LayoutSpec = {
  name: "plain",
  background: "bg1",
  placeholders: [{ name: "title", kind: "title", idx: 0, box: { x: 1, y: 1, w: 8, h: 2 }, font: "heading", sizePt: 24, lineSpacingPt: 28, charSpacingPt: 0, bold: false, colour: "tx1" }],
};

function writer(): DeckWriter {
  const w = createPptxTsWriter();
  w.setSlideSize(40 / 3, 7.5);
  w.setTheme(themeFromStyle(loadStyle(harbourDir)));
  w.defineLayout(LAYOUT);
  return w;
}

/** The literal colour elements of the one slide part. */
async function slideColours(w: DeckWriter): Promise<string[]> {
  const pkg = unzipSync(await w.toBytes());
  return strFromU8(pkg["ppt/slides/slide1.xml"]!).match(/<a:(srgbClr|sysClr|scrgbClr|hslClr|prstClr)\b[^>]*>/g) ?? [];
}

/** How DrawingML writes a style colour like #a3123a. */
const srgb = (role: string) => `<a:srgbClr val="${(harbourRoles[role] as string).slice(1).toUpperCase()}"/>`;

describe("fixed colours in a slide (D76)", () => {
  test("a status colour written into a slide is the style's value for that role", async () => {
    const w = writer();
    w.addSlide("plain", { title: ["On time", { text: "Contradicted", colour: "status-negative" }] });
    expect(await slideColours(w)).toEqual([srgb("status-negative")]);
  });

  test("an evidence colour written into a slide is the style's value for that role", async () => {
    const w = writer();
    w.addSlide("plain", { title: [{ text: "Stated by the harbour master", colour: "evidence-stated" }] });
    expect(await slideColours(w)).toEqual([srgb("evidence-stated")]);
  });

  test("a literal colour or a surface role is rejected at compile time and with an error", () => {
    const w = writer();
    // @ts-expect-error: a literal colour is not a status or evidence role.
    const literal: FixedColourRole = "#ff0000";
    // @ts-expect-error: a surface role is a theme slot, not a fixed colour.
    const surface: FixedColourRole = "accent";
    for (const colour of [literal, surface]) {
      expect(() => w.addSlide("plain", { title: [{ text: "x", colour }] })).toThrow(FolioError);
      expect(() => w.addSlide("plain", { title: [{ text: "x", colour }] })).toThrow(`not a status or evidence role: ${colour}`);
    }
  });
});
