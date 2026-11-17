import { flowTexts, flowTextWords, FLOW_DIAGRAM_CSS, renderFlowHtml, type FlowDiagram } from "../flow-diagram";
import { placeFlow, type Placement } from "../flow-placement";
import { defineComponent, type FieldProblem } from "./definition";

// Ticket #34: the decision tree, the first flow diagram (D37, D66, D67). Its
// one field holds the flow source in Mermaid flowchart syntax, which Pele
// reads and places (src/flow-placement.ts). folio turns the places into
// diagram data and draws it (src/flow-diagram.ts); Pele's drawing never
// reaches an output.

const SCHEMA = { flow: { kind: "text", required: true } } as const;

// The check, the drawing and the plain-text copy each need the placement of
// the same source: Pele runs once per source text.
const placements = new Map<string, Placement>();
function placement(flow: string): Placement {
  const known = placements.get(flow);
  if (known !== undefined) return known;
  const placed = placeFlow(flow);
  placements.set(flow, placed);
  return placed;
}

/**
 * The diagram data of a checked source (the check has failed the build on
 * any other): Pele's places in a slide region (D90), the page drawing
 * elsewhere (D89). Both hold the same texts in the same order, so the
 * plain-text copy reads either.
 */
function diagramOf(flow: string, inSlideRegion = false): FlowDiagram {
  const placed = placement(flow);
  if (!placed.ok) throw new Error(`decision tree drawn from a source that failed its check: ${placed.problem.reason}`);
  return inSlideRegion ? placed.diagram : placed.pageDiagram;
}

/** #44: the diagram data of a checked source in a slide region (D90: Pele's places), for the PowerPoint renderer. */
export const slideFlowDiagram = (flow: string): FlowDiagram => diagramOf(flow, true);

/** D17, D37: the source must be one that Pele reads and places; a fault names its line in the flow source. */
function checkFlow(fields: { flow: string }): FieldProblem[] {
  const placed = placement(fields.flow);
  if (placed.ok) return [];
  return [{ path: ["flow"], reason: placed.problem.reason, ...(placed.problem.line === undefined ? {} : { fieldLine: placed.problem.line }) }];
}

export const decisionTree = defineComponent({
  name: "decision-tree",
  purpose: "Shows a decision tree: steps and questions as nodes joined by lines, with a label such as Yes or No on a line, placed from a Mermaid flowchart source.",
  form: "fenced",
  example: {
    fields: {
      flow: "flowchart LR\n  request(Pilot request) --> roadmap(Fits the roadmap?)\n  roadmap -->|Yes| pilot[Run a four-week pilot]\n  roadmap -->|No| backlog[Park in backlog]\n",
    },
  },
  schema: SCHEMA,
  variants: ["plain"],
  variantHelp: {
    plain: "flow holds the source as a literal block (flow: | and the lines under it): flowchart LR (left to right) or flowchart TD (top down), then one line per line of the tree, such as a(Question?) -->|Yes| b[Step]; lines are --> (with an arrow) or --- (no arrow); write nodes as id(text) or id[text], not diamonds; \"end\" cannot name a node; the first node with no line in is the start; the diagram fills its region, and the build fails when its text is smaller than the smallest type role, so give a wide tree TD or fewer nodes; on a page the tree also fits the page height: its text shrinks down to the smallest type role, and a tree still taller than the page fails the build at its flow line, because a tree is never split over pages (D129)",
  },
  check: checkFlow,
  // A diagram's text in the reading order that its HTML drawing prints (D66): until native diagrams, plain lines.
  plainText: (fields) => flowTexts(diagramOf(fields.flow)).map(flowTextWords),
  renderers: {
    html: {
      render: (content, _markdown, place) => renderFlowHtml(diagramOf(content.fields.flow, place?.inSlideRegion === true), "decision-tree", content.fieldLines?.["flow"]),
      css: { plain: FLOW_DIAGRAM_CSS },
    },
  },
});
