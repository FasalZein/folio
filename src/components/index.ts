import { callout } from "./callout";
import { contents } from "./contents";
import type { ComponentDefinition, ComponentForm, Schema } from "./definition";
import { statRow } from "./stat-row";

/** Every component folio knows, by name. Add a component here and nowhere else. */
export const COMPONENTS: ReadonlyMap<string, ComponentDefinition<Schema>> = new Map(
  [callout, statRow, contents].map((definition) => [definition.name, definition as ComponentDefinition<Schema>]),
);

/** The component of one source form with this name, if folio knows one. */
export function componentOfForm(form: ComponentForm, name: string): ComponentDefinition<Schema> | undefined {
  const definition = COMPONENTS.get(name);
  return definition?.form === form ? definition : undefined;
}

/** The names of every component of one source form. */
export function namesOfForm(form: ComponentForm): string[] {
  return [...COMPONENTS.values()].filter((d) => d.form === form).map((d) => d.name);
}
