// The shape check of Pele's result (#34). This test calls the placement step
// directly (AGENTS.md T1 exception): the pinned Pele release always writes the
// form folio reads, so no source reaches the check through `folio build`.
// The test feeds the placement step Pele's real result for the spike's tree,
// changed the way a later release could change it, and expects the build
// error that names what changed.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse, render, type FlowchartModel } from "pele";
import { PeleShapeError, placeFlow, readPlacement } from "../src/flow-placement";
import { FolioError } from "../src/errors";

const source = readFileSync(join(import.meta.dir, "..", "spike", "pptx", "diagrams", "decision.mmd"), "utf8");
const model = parse(source) as FlowchartModel;
const svg = render(model, { padding: 0 }).svg;

const changes = [
  { name: "the node layer is renamed", change: (s: string) => s.replace('class="pele-nodes"', 'class="pele-node-layer"'), detail: 'holds no <g class="pele-nodes">' },
  { name: "a node is placed with another transform", change: (s: string) => s.replace(/transform="translate\(([\d.]+),([\d.]+)\)"/, 'transform="matrix(1,0,0,1,$1,$2)"'), detail: 'has no transform "translate(x,y)"' },
  { name: "a line path uses a relative command", change: (s: string) => s.replace(/d="M([\d.]+),([\d.]+)L/, 'd="M$1,$2l'), detail: "has path data folio does not read" },
  { name: "the line of an edge loses its id", change: (s: string) => s.replace('<g class="pele-edge" data-id="L_request_roadmap_0">', '<g class="pele-edge">'), detail: 'no <g class="pele-edge" data-id="L_request_roadmap_0">' },
  { name: "the root loses its viewBox", change: (s: string) => s.replace(/viewBox="[^"]*"/, ""), detail: 'the root <svg> has no viewBox "0 0 width height"' },
  { name: "the result is not SVG", change: () => "<html></html>", detail: "the result is not one <svg> element" },
];

describe("the shape check of Pele's result", () => {
  test("Pele's result for the spike's tree has the form folio reads: 7 nodes, 6 lines, 4 labels", () => {
    const placed = placeFlow(source);
    if (!placed.ok) throw new Error(placed.problem.reason);
    expect([placed.diagram.nodes.length, placed.diagram.lines.length, placed.diagram.labels.length]).toEqual([7, 6, 4]);
    // DESIGN.md "Diagram rules": every line is straight and orthogonal.
    for (const line of placed.diagram.lines) {
      line.points.slice(1).forEach((point, i) => expect(point.x === line.points[i]!.x || point.y === line.points[i]!.y).toBe(true));
    }
  });

  for (const { name, change, detail } of changes) {
    test(`fails with a clear message when ${name}`, () => {
      let error: unknown;
      try {
        readPlacement(model, change(svg), source);
      } catch (thrown) {
        error = thrown;
      }
      expect(error).toBeInstanceOf(PeleShapeError);
      // A FolioError fails the build with its message and no stack trace.
      expect(error).toBeInstanceOf(FolioError);
      expect((error as Error).message).toStartWith("Pele's result no longer has the form folio reads (folio reads pele 1.13.0): ");
      expect((error as Error).message).toContain(detail);
    });
  }
});
