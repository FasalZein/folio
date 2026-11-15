// #80: after pptx-ts writes the package, src/pptx-ts-writer.ts patches its
// XML (per-point number formats, the chart text style, autofit off). Each
// patch must fail the build when pptx-ts output no longer has what it changes.
//
// This test runs at the module seam, not at the command seam (T1), on
// purpose: pptx-ts 5.0.0 is pinned, so no source given to `folio build` can
// make its output miss a patch. The test gives patchPackage the parts as
// pptx-ts 5.0.0 writes them, then the same parts with the patched XML changed.
import { describe, expect, test } from "bun:test";
import { strToU8, zipSync } from "fflate";
import type { BarChartSpec } from "../src/deck-writer";
import { FolioError } from "../src/errors";
import { patchPackage } from "../src/pptx-ts-writer";

const CHART_PART = "ppt/charts/chart1.xml";
const SLIDE_PART = "ppt/slides/slide1.xml";

const spec: BarChartSpec = {
  box: { x: 0, y: 0, w: 4, h: 3 },
  categories: ["Harbour", "Riverside"],
  series: { name: "Visits", values: [{ value: 3, format: "0" }, { value: 2.5, format: "0.0" }] },
  highlight: undefined,
  colours: { bar: "accent1", highlight: "accent2", text: "tx1", axis: "tx2" },
  axisLinePt: 1,
  font: "body",
  sizePt: 14,
  boldValues: false,
  gapWidthPct: 50,
  plot: { x: 0.2, w: 0.7 },
  valueMax: undefined,
};

// The chart part as pptx-ts 5.0.0 writes it, cut to the parts the patches read.
const CHART_LABELS = '<c:dLbls><c:numFmt formatCode="0" sourceLinked="0"/><c:showVal val="1"/></c:dLbls>';
const chartXml = (labels: string, externalData: string) => `<c:chartSpace><c:chart><c:plotArea><c:barChart><c:ser>${labels}</c:ser></c:barChart></c:plotArea></c:chart>${externalData}</c:chartSpace>`;
const CHART = chartXml(CHART_LABELS, '<c:externalData r:id="rId1"/>');
const slideXml = (bodyPr: string) => `<p:sld><p:cSld><p:spTree><p:sp><p:txBody>${bodyPr}<a:p/></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`;
const SLIDE = slideXml('<a:bodyPr wrap="square" anchor="t"></a:bodyPr>');

const patch = (parts: Record<string, string>, charts: readonly BarChartSpec[]) =>
  patchPackage(zipSync(Object.fromEntries(Object.entries(parts).map(([name, xml]) => [name, strToU8(xml)]))), charts, []);

/** The message of the error a patch throws; fails when it throws none or not a FolioError. */
function failure(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(FolioError);
    return (error as FolioError).message;
  }
  throw new Error("the patch did not fail");
}

describe("the XML patches after the pptx-ts write (#80)", () => {
  test("the parts as pptx-ts 5.0.0 writes them take every patch", () => {
    expect(() => patch({ [CHART_PART]: CHART, [SLIDE_PART]: SLIDE }, [spec])).not.toThrow();
  });

  test("a chart with no series data labels in one number format fails, naming the chart part", () => {
    const labels = '<c:dLbls><c:showVal val="1"/></c:dLbls>';
    expect(failure(() => patch({ [CHART_PART]: chartXml(labels, '<c:externalData r:id="rId1"/>') }, [spec]))).toBe(
      `${CHART_PART}: expected the series data labels with one number format from pptx-ts, found none`,
    );
  });

  test("a chart with no external data element fails, naming the chart part", () => {
    expect(failure(() => patch({ [CHART_PART]: chartXml(CHART_LABELS, "") }, [spec]))).toBe(`${CHART_PART}: expected <c:externalData> from pptx-ts to put the chart text style before, found none`);
  });

  test("a slide text body with no autofit setting after the patch fails, naming the slide part", () => {
    expect(failure(() => patch({ [SLIDE_PART]: slideXml('<a:bodyPr wrap="square" anchor="t"/>') }, []))).toBe(
      `${SLIDE_PART}: expected every <a:bodyPr> from pptx-ts to be empty, so autofit can be set off; 1 is not`,
    );
  });
});
