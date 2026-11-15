// #79: a big number tile puts its number at the foot of the tile, so the
// room above the number allows for the lines of the label. Those lines must
// be the lines the text fit prediction gives (src/text-fit.ts): a line breaks
// only at a space, and a no-break space (U+00A0) holds its words together.
// The test renders a row of tiles in-process and reads the PowerPoint XML: the
// number of a tile whose label takes more lines sits that many label lines
// lower in its tile, so its space before is that much smaller.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { strFromU8, unzipSync } from "fflate";
import { parseDeck } from "../src/deck";
import { renderDeckPptx } from "../src/deck-pptx";
import { loadStyle } from "../src/style";
import { predictLines } from "../src/text-fit";

/** DrawingML units per point. */
const EMU_PER_PT = 12700;
/** A label whose no-break space falls where the first line ends: the prediction keeps "Patients visits" together. */
const NBSP_LABEL = "North evening seen in Patients\u00a0visits visits May since percent";
const SHORT_LABEL = "Clinics";

const deckSource = `::slide{layout="tile-grid"}

:::title
Tiles
:::

:::tiles
\`\`\`stat-row
items:
${[SHORT_LABEL, NBSP_LABEL, SHORT_LABEL, SHORT_LABEL].map((label) => `  - label: "${label}"\n    value: "6"\n    fill: tile`).join("\n")}
\`\`\`
:::
`;

type Tile = { widthPt: number; label: { text: string; sizePt: number; lineSpacingPt: number }; valueBeforePt: number };

function tiles(xml: string): Tile[] {
  return [...xml.matchAll(/<p:sp>([\s\S]*?)<\/p:sp>/g)].map(([, sp]) => sp!).filter((sp) => /name="block-1-tile-\d+"/.test(sp)).map((sp) => {
    const cx = Number(sp.match(/<a:ext cx="(\d+)"/)![1]);
    const lIns = Number(sp.match(/lIns="(\d+)"/)![1]);
    const rIns = Number(sp.match(/rIns="(\d+)"/)![1]);
    const [label, value] = [...sp.matchAll(/<a:p>([\s\S]*?)<\/a:p>/g)].map(([, p]) => p!);
    return {
      widthPt: (cx - lIns - rIns) / EMU_PER_PT,
      label: { text: label!.match(/<a:t>([^<]*)<\/a:t>/)![1]!, sizePt: Number(label!.match(/sz="(\d+)"/)![1]) / 100, lineSpacingPt: Number(label!.match(/<a:lnSpc><a:spcPts val="(\d+)"/)![1]) / 100 },
      valueBeforePt: Number(value!.match(/<a:spcBef><a:spcPts val="(\d+)"/)![1]) / 100,
    };
  });
}

describe("a big number tile", () => {
  test("allows for the label lines the text fit prediction gives, with a no-break space in the label", async () => {
    const style = loadStyle("gulf");
    const pptx = await renderDeckPptx(parseDeck(deckSource, "tiles.md", undefined), style, "tiles.md");
    const [short, nbsp] = tiles(strFromU8(unzipSync(pptx.bytes)["ppt/slides/slide1.xml"]!));
    expect(nbsp!.label.text).toBe(NBSP_LABEL);
    // The label role's upright font file: what the prediction and the tile measure with.
    const fontFile = style.fonts.find((f) => f.family === style.roles.label.family && f.style === "normal")!;
    const predict = async (text: string) => (await predictLines([{ slide: 1, region: "tile", paragraphs: [text], family: fontFile.family, fontFile: new Uint8Array(readFileSync(fontFile.path)), sizePt: nbsp!.label.sizePt, lineSpacingPt: nbsp!.label.lineSpacingPt, charSpacingPt: 0, widthPt: nbsp!.widthPt }]))[0]!.lines;
    const lines = await predict(NBSP_LABEL);
    expect({ lines, short: await predict(SHORT_LABEL) }).toEqual({ lines: 3, short: 1 });
    // spcBef is written in hundredths of a point; allow that rounding.
    expect(Math.abs(short!.valueBeforePt - nbsp!.valueBeforePt - (lines - 1) * nbsp!.label.lineSpacingPt)).toBeLessThanOrEqual(0.02);
  });
});
