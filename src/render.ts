import type { Root } from "mdast";
import rehypeStringify from "rehype-stringify";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import type { Element, Root as HtmlRoot, RootContent as HtmlContent } from "hast";
import type { BodyTextWidth, ComponentNode } from "./components/definition";
import { COMPONENTS, STYLED_PARTS } from "./components/index";
import { keepMarkersWithWords } from "./endnote-marker";
import type { FrontMatter } from "./front-matter";
import { COVER_CLASS } from "./components/cover";
import { furnitureCss, NO_FURNITURE_CSS } from "./furniture";
import { coverLogo, coverLogoCss, headerLogoCss } from "./logos";
import { ROLE_NAMES, TYPE_FIELDS } from "./roles";
import { markComponent, markSourceLines } from "./source-marks";
import { bodySizePt, holdsWeight, lengthPt, type Style } from "./style";
import { textWidthMeasure } from "./text-fit";

/** The component definition for a checked component node. */
function definitionOf(node: ComponentNode) {
  const definition = COMPONENTS.get(node.name);
  // parseSource made this node only for a known component.
  if (definition === undefined) throw new Error(`no component named ${node.name}`);
  return definition;
}

/** The plain heading above the notes list (D63). It is not a section: no contents entry, no running header. */
export const NOTES_HEADING = "Notes";

/**
 * D63: drops the link from each note back to its marker, which remark-rehype
 * adds. Its arrow glyph need not be in a style font, and a missing glyph fails
 * the fonts embedded check; back-links are out of scope for ticket #22.
 */
function dropNoteBackLinks() {
  const isBackLink = (node: HtmlContent): node is Element => node.type === "element" && node.properties.dataFootnoteBackref !== undefined;
  return (tree: HtmlRoot) => {
    const visit = (node: HtmlRoot | HtmlContent) => {
      if (!("children" in node)) return;
      const children = node.children as HtmlContent[];
      const kept = children.filter((child, i) => !isBackLink(child) && !(child.type === "text" && child.value.trim() === "" && children[i + 1] !== undefined && isBackLink(children[i + 1]!)));
      children.splice(0, children.length, ...kept);
      for (const child of kept) visit(child);
    };
    visit(tree);
  };
}

/** CSS pixels per point: a CSS length on SVG text is in the SVG's user units, one per px. */
const PX_PER_PT = 4 / 3;

/**
 * #118: the body role's text width as Chrome draws it: the style's upright
 * body font file that holds the body weight (as @font-face matches it), with
 * the body tracking after every character. An em tracking is relative to the
 * text's own size; other lengths are CSS px, one per user unit. The font file
 * is parsed on first use, so a document with no chart never reads it.
 */
function bodyTextWidth(style: Style): BodyTextWidth {
  const body = style.roles.body;
  // loadStyle checked that the body family has a font file.
  const files = style.fonts.filter((file) => file.family === body.family);
  const file = files.find((f) => f.style === "normal" && holdsWeight(f.weight, body.weight)) ?? files.find((f) => f.style === "normal") ?? files[0]!;
  let measure: ReturnType<typeof textWidthMeasure> | undefined;
  return (text, size) => {
    measure ??= textWidthMeasure(file);
    const tracking = body.tracking.endsWith("em") && !body.tracking.endsWith("rem") ? Number(body.tracking.slice(0, -2)) * size : lengthPt(body.tracking, bodySizePt(style)) * PX_PER_PT;
    return measure(text, size, tracking);
  };
}

// Each checked component goes to its definition's HTML renderer.
// remark-rehype drops raw HTML by default; rejecting it is ticket #13.
// D63: remark-rehype numbers note markers in citation order (a note cited
// twice keeps its number) and adds the notes list after the last body block.
// #118: a renderer measures text with the style's body font file.
export const treeToHtml = (style: Style) => {
  const bodyWidth = bodyTextWidth(style);
  return unified()
    .use(remarkRehype, {
      footnoteLabel: NOTES_HEADING,
      footnoteLabelTagName: "h2",
      // The default hides the heading for screen readers only; folio prints it.
      footnoteLabelProperties: {},
      handlers: {
        folioComponent: (state, node: ComponentNode) =>
          markComponent(node, definitionOf(node).renderers.html.render(node.content, (body) => state.all({ type: "root", children: body }), node.place, bodyWidth)),
      },
    })
    .use(dropNoteBackLinks)
    .use(coverLogo, style)
    .use(keepMarkersWithWords, style.variants)
    .use(markSourceLines)
    .use(rehypeStringify);
};

// Component styling lives with each component's HTML renderer (src/components/).
/** The styling of every component and of the endnote marker, in the variant the style chooses (D26). A CSS block that several components list (the diagram card, src/diagram.ts DIAGRAM_CSS) appears once. */
export function componentCss(style: Style): string {
  const blocks = STYLED_PARTS
    .map((definition) => {
      const variant = style.variants.get(definition.name);
      const css = variant === undefined ? undefined : definition.renderers.html.css[variant];
      // loadStyle chose an allowed variant for every component.
      if (css === undefined) throw new Error(`no styling for variant ${String(variant)} of ${definition.name}`);
      return typeof css === "string" ? [css] : css;
    })
    .flat();
  return [...new Set(blocks)].join("\n");
}

// Base page styling. D14: it names roles only, never a raw colour, font family
// or size. The type shorthand sets every field of one type role.
export const typeRole = (role: string) =>
  `font-family: var(--${role}-family); font-size: var(--${role}-size); font-weight: var(--${role}-weight); line-height: var(--${role}-line-height); letter-spacing: var(--${role}-tracking);`;

export const BASE_CSS = `
html { background: var(--paper); color: var(--ink); font-size: var(--body-size); -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; ${typeRole("body")} font-variant-numeric: lining-nums; }
h1 { margin: 0 0 var(--space-5); ${typeRole("title")} }
/* Heading levels (#88, styles/gulf/DESIGN.md): each level a step down, roles only. Level 3 is the body role at the label role's weight. */
h2, h3, h4, h5, h6 { break-after: avoid; }
h2 { margin: var(--space-6) 0 var(--space-3); ${typeRole("heading")} }
h3 { margin: var(--space-5) 0 var(--space-2); ${typeRole("body")} font-weight: var(--label-weight); }
h4, h5, h6 { margin: var(--space-4) 0 var(--space-1); ${typeRole("label")} color: var(--muted); }
p, ul, ol, table, blockquote { margin: 0 0 var(--space-3); }
ul, ol { padding-left: var(--space-5); }
li > ul, li > ol { margin: 0; }
a { color: var(--accent); }
blockquote { padding-left: var(--space-4); border-left: var(--line-weight) solid var(--line); color: var(--muted); }
hr { border: 0; border-top: var(--line-weight) solid var(--line); margin: var(--space-5) 0; }
table { border-collapse: collapse; font-variant-numeric: tabular-nums lining-nums; }
th { text-align: left; ${typeRole("label")} color: var(--muted); }
/* Picture frame (D111, styles/gulf/DESIGN.md): the column width, height by its proportions, the card corner, a muted caption under it. */
figure { margin: var(--space-4) 0 var(--space-3); break-inside: avoid; }
figure img { display: block; width: 100%; height: auto; border-radius: var(--radius-card); }
figcaption { margin-top: var(--space-3); ${typeRole("body")} color: var(--muted); }
/* Chrome's own monospace font is not a style font, so the fonts embedded build check (T3) fails on it. No role names a monospace family yet. */
code, pre { font-family: inherit; }
/* Endnotes (D63): the notes list at the end. The marker at each place of citation is in its variant's styling (src/endnote-marker.ts, D125). */
section[data-footnotes] { margin-top: var(--space-6); padding-top: var(--space-3); border-top: var(--line-weight) solid var(--line); }
section[data-footnotes] h2 { margin-top: 0; }
`;

/** Turns every role of the style into CSS variables, named after the role. */
export function roleVariables(style: Style): string {
  const lines: string[] = [];
  for (const role of ROLE_NAMES) {
    const value = style.roles[role];
    if (typeof value === "object") {
      for (const field of TYPE_FIELDS) {
        const v = value[field];
        lines.push(`--${role}-${field}: ${field === "family" ? JSON.stringify(v) : v};`);
      }
    } else {
      lines.push(`--${role}: ${value};`);
    }
  }
  return `:root {\n${lines.join("\n")}\n}`;
}

// D31: the style carries its font files. They are inlined so that Chrome loads
// them from a page with no base URL.
export function fontFaces(style: Style): string {
  return style.fonts
    .map((font) => {
      const data = Buffer.from(font.data.buffer, font.data.byteOffset, font.data.byteLength).toString("base64");
      const media = font.format === "opentype" ? "font/otf" : "font/ttf";
      return `@font-face { font-family: ${JSON.stringify(font.family)}; src: url(data:${media};base64,${data}) format("${font.format}"); font-weight: ${font.weight}; font-style: ${font.style}; }`;
    })
    .join("\n");
}

// Chrome does not read CSS variables for the page size and margins in @page,
// so the page geometry roles are written in directly. The page size and the
// page furniture belong to the document type (D5, D6, D23); the furniture sits
// in the page margin boxes.
// Ticket #24: the html background paints only the page area inside the
// margins; the page box itself prints white. A background on @page fills the
// whole page, margins included, so the furniture sits on paper. Chrome does
// read the role variable for this background (checked on Chrome 158).
function pageRule(style: Style, frontMatter: FrontMatter): string {
  const r = style.roles;
  const type = frontMatter.type;
  return `@page {
size: ${type.pageSize.widthMm}mm ${type.pageSize.heightMm}mm; margin: ${r["page-margin-top"]} ${r["page-margin-right"]} ${r["page-margin-bottom"]} ${r["page-margin-left"]}; background: var(--paper);
${furnitureCss(type.furniture, frontMatter)}
${headerLogoCss(style)}
}
${coverPageRule(style, frontMatter)}`;
}

// Ticket #31 (D22, D23): the cover is a fixed full page of a flow document,
// on a named page with no running header, footer or page number. It is as
// tall as the page's content area, written in as values like the @page rule.
// D129: the body holds that height as --page-content-height; a flow diagram
// on a page, and a card that holds one, fits it (src/flow-diagram.ts).
function coverPageRule(style: Style, frontMatter: FrontMatter): string {
  const r = style.roles;
  return `@page ${COVER_CLASS} {
${NO_FURNITURE_CSS}
}
body { --page-content-height: calc(${frontMatter.type.pageSize.heightMm}mm - ${r["page-margin-top"]} - ${r["page-margin-bottom"]}); }
.${COVER_CLASS} { box-sizing: border-box; height: var(--page-content-height); }
${coverLogoCss(style)}`;
}

// Ticket #17: in a browser window the HTML file shows the page as a paper
// column of the page width on a ground, with the page margins as padding.
// Every rule sits under @media screen, so printing (print media) ignores it
// and the PDF does not change. Page furniture lives in @page margin boxes and
// shows only in print.
function screenRule(frontMatter: FrontMatter): string {
  return `@media screen {
html { background: var(--line); }
body { box-sizing: border-box; max-width: ${frontMatter.type.pageSize.widthMm}mm; margin: var(--space-6) auto; padding: var(--page-margin-top) var(--page-margin-right) var(--page-margin-bottom) var(--page-margin-left); background: var(--paper); }
}`;
}

/** Turns a checked document tree (from parseSource) into a complete HTML page in the given style and document type. */
export async function renderDocument(tree: Root, style: Style, frontMatter: FrontMatter): Promise<string> {
  const html = treeToHtml(style);
  const body = html.stringify(await html.run(tree));
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
${fontFaces(style)}
${roleVariables(style)}
${pageRule(style, frontMatter)}
${BASE_CSS}
${componentCss(style)}
${screenRule(frontMatter)}
</style>
</head>
<body>
${body}
</body>
</html>
`;
}
