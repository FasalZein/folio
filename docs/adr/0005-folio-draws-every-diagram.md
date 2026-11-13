# folio draws every diagram; Pele only places flow diagrams

The spike turned Pele's SVG drawing into native PowerPoint shapes. The mechanics passed, and the owner rejected the look: small, thin lines, plain boxes. We decided that folio draws every diagram itself in HTML and in PowerPoint from one set of diagram data, with nodes that are the style's own cards, pills and chips, and that Pele is used only to place the nodes and lines of a flow diagram. We did not keep Pele's drawing with stronger theming, because its boxes and line rules would stay outside the style's variants, and the two outputs would again come from a conversion instead of from the same data. We did not drop flow diagrams, because the proof set needs a decision tree and an org chart.

## Consequences

Each flow diagram type costs a folio drawing in two renderers. folio still depends on what Pele returns for placement, which Pele does not document, so the Pele version stays pinned and checked. Pele's own look is never seen in a folio output.
