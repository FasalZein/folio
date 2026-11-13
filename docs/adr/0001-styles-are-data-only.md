# Styles are data only

The owner wants hundreds of styles, any of which any company can use. We decided that a style is a data file with a value for every role and one variant choice per component, and that a style may never carry its own CSS or code. This keeps the promise that every component works in every style, and it makes styles cheap enough for an agent to generate from a reference image.

## Considered Options

- Own CSS per style: most freedom, but nothing guarantees a component still works in a given style.
- Data plus an optional CSS escape hatch: the escape hatch becomes the normal path and the guarantee is lost.

## Consequences

A style cannot do what no variant allows. A new shape is added to the shared component as a variant, which is design work, and then every style can use it.
