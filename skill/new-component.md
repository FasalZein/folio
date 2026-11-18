# Ask for a new component or variant

The style draws every shape, and each shape is a component or a variant in the catalogue (D26). When the content needs a shape that the catalogue lacks, the design agent designs it and the design-builder agent builds it, through design-craft and design-qa (D48). Your part is the **request**: a ticket text that tells them what the content needs. The source keeps words, numbers and listed components only.

## Steps

### 1. State the need

Write down, from the owner's material:

- the content itself: every item, part and number of one real example, as the material writes it;
- what the reader must do with it (compare rows, find one value, follow an order, see a change), from the brief or from what the material compares;
- for each listed component that comes near, the one reason it does not carry this content.

Done when the need names the real content, the reader's task, and a reason for each near component.

### 2. Check `folio describe` once more

Run `folio describe`, then `folio describe <component>` for each near component of step 1. Read its fields and each of its variants. The variant the style picks is under variants in the style's style.json.

- A component or a variant fits, and the style picks that variant: use it, and go back to SKILL.md step 3.
- A variant fits, but the style picks another one: the request asks for the style to pick it (a **variant choice**).
- Nothing fits, but one component holds the same content in another shape: the request asks for a new variant of that component.
- Nothing fits: the request asks for a new component.

Done when you have named the request kind: variant choice, new variant, or new component.

### 3. Write the request

Write the request in a file beside the source, named `<source name>-request.md`, in the request shape below. When the brief and the material leave a point open, write "not stated in the brief" for it; the design round settles it with the owner.

Done when every section of the request shape is filled from step 1 or holds "not stated in the brief", and the request names no colour value, font name or size.

### 4. Keep the document whole

Put the content in the source in the nearest listed component, or in plain Markdown paragraphs and lists, so every fact stays in the build. Then go back to SKILL.md step 4 (build); the step 7 report names the request kind and the path of the request file.

Done when the source holds every fact of step 1.

## Request shape

A folio ticket: a title, then these sections in this order. Two files feed it: the catalogue lists D45 (first release) and D46 (held for later) in `<this skill's folder>/../docs/specs/folio.md`, and the role names in the style file, `<this skill's folder>/../styles/<style>/style.json`.

- **Title**: the request kind and the content. When the need matches a catalogue item of D45 or D46, use that item's name, such as "New component: comparison table with ticks".
- **What to build**: two or three sentences: the content, the reader's task, and why each near component does not carry it (step 1).
- **Content**: the real example of step 1 as a list of its parts; for each part, text or a number (with its unit, as the material writes it), and whether every example has it. Give the most items one example holds in the material, and the longest text of each part.
- **Renderers**: one line for each output. Pages and slides (the HTML renderer): the document types the content sits in, and the slide layout: a listed one, or a new one named as in D45. PowerPoint: an editable native object (a table, a chart, shapes) or a plain text copy, as the brief asks.
- **Style roles**: for each part of the shape, the roles you propose, as the part has them: its colour role, type role, spacing step, radius and line weight. The design round decides. Name roles only (D14). A part that needs a role the list lacks is a new role (D27): name the part and what it shows.
- **Variants**: the shape the content needs, and each other shape the material shows. For a new variant or a variant choice, the style that picks it.
- **Acceptance criteria**: checkboxes: the content builds in the style in each output the Renderers line names; every value and label is found in the PDF text; the .pptx holds it as the Renderers line says; a reference image is stored (T5); the design-qa result is in the close comment.
- **Decisions**: D14, D26, D48, and the catalogue decision of the title (D45 or D46).
- **Lane**: design (look round with the owner), then design-builder, through design-craft and design-qa (D48).
