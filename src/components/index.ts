import { barChart } from "./bar-chart";
import { callout } from "./callout";
import { card } from "./card";
import { contents } from "./contents";
import { decisionTree } from "./decision-tree";
import { cover } from "./cover";
import { dataTable } from "./data-table";
import type { ComponentDefinition, ComponentForm, Schema, VariantStyling } from "./definition";
import { endnoteMarker } from "../endnote-marker";
import { grid } from "./grid";
import { label } from "./label";
import { mark } from "./mark";
import { nestedArcs } from "./nested-arcs";
import { rankedBarList } from "./ranked-bar-list";
import { statRow } from "./stat-row";
import { timeline } from "./timeline";

/** Every component folio knows, by name. Add a component here and nowhere else. */
export const COMPONENTS: ReadonlyMap<string, ComponentDefinition<Schema>> = new Map(
  [callout, statRow, contents, cover, card, grid, label, mark, timeline, nestedArcs, decisionTree, barChart, rankedBarList, dataTable].map((definition) => [definition.name, definition as ComponentDefinition<Schema>]),
);

/** Every part whose variant a style chooses (D26): the components, then the endnote marker (D125). */
export const STYLED_PARTS: readonly VariantStyling[] = [...COMPONENTS.values(), endnoteMarker];

/** The component of one source form with this name, if folio knows one. */
export function componentOfForm(form: ComponentForm, name: string): ComponentDefinition<Schema> | undefined {
  const definition = COMPONENTS.get(name);
  return definition?.form === form ? definition : undefined;
}

/** The names of every component of one source form. */
export function namesOfForm(form: ComponentForm): string[] {
  return [...COMPONENTS.values()].filter((d) => d.form === form).map((d) => d.name);
}
