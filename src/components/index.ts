import { callout } from "./callout";
import type { ComponentDefinition, Schema } from "./definition";

/** Every component folio knows, by name. Add a component here and nowhere else. */
export const COMPONENTS: ReadonlyMap<string, ComponentDefinition<Schema>> = new Map(
  [callout].map((definition) => [definition.name, definition as ComponentDefinition<Schema>]),
);
