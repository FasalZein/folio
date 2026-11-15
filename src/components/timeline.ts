import { DIAGRAM_CSS, diagramTexts, GRID_DIAGRAM_CSS, renderDiagramHtml, type DiagramLabel, type DiagramNode, type GridDiagram } from "../diagram";
import { defineComponent, type FieldProblem, type FieldValues } from "./definition";

// Ticket #32: the timeline, the first grid diagram (D36, D67). Phases sit as
// pill bars on a date grid of month columns with a label per quarter (D79).
// The component turns its fields into diagram data (src/diagram.ts, D66);
// the renderers draw from that data. The current phase is drawn in the panel
// colour, the others in the tint (styles/gulf/DESIGN.md, "Diagram rules").

const MONTHS_PER_QUARTER = 3;
const MONTHS_PER_YEAR = 12;

const PHASE = {
  name: { kind: "text", required: true },
  start: { kind: "month", required: true },
  end: { kind: "month", required: true },
  current: { kind: "flag", required: false },
  items: { kind: "text-list", required: false },
} as const;

const SCHEMA = { phases: { kind: "list", item: PHASE, required: true } } as const;

type TimelineFields = FieldValues<typeof SCHEMA>;

/** A month written YYYY-MM as a count of months, so that months compare and subtract. */
function monthIndex(month: string): number {
  const [year, number] = month.split("-").map(Number);
  return (year ?? 0) * MONTHS_PER_YEAR + (number ?? 1) - 1;
}

/** D17: a phase ends in or after its start month; at most one phase is current. */
function checkPhases(fields: TimelineFields): FieldProblem[] {
  const problems: FieldProblem[] = [];
  let current: number | undefined;
  fields.phases.forEach((phase, i) => {
    if (monthIndex(phase.end) < monthIndex(phase.start)) problems.push({ path: ["phases", i, "end"], reason: `the phase ends in ${phase.end}, before it starts in ${phase.start}` });
    if (phase.current !== true) return;
    if (current === undefined) current = i;
    else problems.push({ path: ["phases", i, "current"], reason: `only one phase can be current, and phases[${current}] ("${fields.phases[current]!.name}") is current already` });
  });
  return problems;
}

/**
 * The diagram data of a timeline (D66, D79): one month column from the start
 * of the quarter of the first start to the end of the quarter of the last end,
 * a quarter label at each quarter, and one pill per phase in its own row. The
 * labels add the year when the phases cross a year. The approved timeline
 * slide (D74) draws no grid lines.
 */
export function timelineDiagram(fields: TimelineFields): GridDiagram {
  const starts = fields.phases.map((phase) => monthIndex(phase.start));
  const ends = fields.phases.map((phase) => monthIndex(phase.end));
  const first = Math.min(...starts) - (Math.min(...starts) % MONTHS_PER_QUARTER);
  const last = Math.max(...ends) + (MONTHS_PER_QUARTER - 1 - (Math.max(...ends) % MONTHS_PER_QUARTER));
  const columns = last - first + 1;
  const rows = fields.phases.length + 1;
  const crossesYear = Math.floor(first / MONTHS_PER_YEAR) !== Math.floor(last / MONTHS_PER_YEAR);

  const quarters = Array.from({ length: columns / MONTHS_PER_QUARTER }, (_, q) => first + q * MONTHS_PER_QUARTER);
  const labels: DiagramLabel[] = quarters.map((month) => {
    const quarter = `Q${(month % MONTHS_PER_YEAR) / MONTHS_PER_QUARTER + 1}`;
    return {
      cell: { column: month - first + 1, columnSpan: MONTHS_PER_QUARTER, row: 1 },
      text: { text: crossesYear ? `${quarter} ${Math.floor(month / MONTHS_PER_YEAR)}` : quarter, role: "label", colour: "muted" },
    };
  });
  const nodes: DiagramNode[] = fields.phases.map((phase, i) => ({
    shape: "pill",
    cell: { column: starts[i]! - first + 1, columnSpan: ends[i]! - starts[i]! + 1, row: i + 2 },
    fill: phase.current === true ? "panel" : "tile",
    text: { text: phase.name, role: "body", colour: phase.current === true ? "panel-ink" : "ink" },
    notes: (phase.items ?? []).map((item) => ({ text: item, role: "label", colour: "muted" })),
  }));
  return { columns, rows, headRows: 1, labels, nodes };
}

export const timeline = defineComponent({
  name: "timeline",
  purpose: "Shows phases as bars on a date grid of months with a label per quarter, each phase from its start month to its end month, with optional items under it.",
  form: "fenced",
  example: {
    fields: {
      phases: [
        { name: "Hire 12 nurses", start: "2027-01", end: "2027-03", current: undefined, items: ["Post the roles", "Interview"] },
        { name: "Evening slots at North Bay", start: "2027-02", end: "2027-05", current: true, items: undefined },
        { name: "Board review", start: "2027-11", end: "2027-12", current: undefined, items: undefined },
      ],
    },
  },
  schema: SCHEMA,
  variants: ["plain"],
  variantHelp: {
    plain: "one pill per phase in its own row on month columns; start and end are months written YYYY-MM, the end month included; current true draws that phase in the panel colour (at most one); items are text lines under the phase",
  },
  check: checkPhases,
  // A diagram's text in the reading order that its HTML drawing prints (D66): until native diagrams, plain lines.
  plainText: (fields) => diagramTexts(timelineDiagram(fields)).map((text) => text.text),
  renderers: {
    html: {
      render: (content) => renderDiagramHtml(timelineDiagram(content.fields), "timeline"),
      css: { plain: [DIAGRAM_CSS, GRID_DIAGRAM_CSS] },
    },
  },
});
