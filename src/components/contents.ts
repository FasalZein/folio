import type { ElementContent } from "hast";
import type { MarkdownBody } from "./definition";
import { defineComponent } from "./definition";

// Ticket #20 (D45): the contents list, leader lines variant only. Nested
// chapters and cards come later. An author writes only the optional title;
// the build fills the entries from the top-level headings (src/contents.ts)
// and the page numbers from the printed PDF (src/contents-pages.ts, D9).

/** The data attribute of an entry's page number slot; its value is the heading id. */
export const PAGE_SLOT_ATTRIBUTE = "data-contents-page";

/** One entry the build put in the body: the heading id and its text. */
type Entry = { id: string; text: string };

/**
 * Reads the entries from the body that src/contents.ts writes: one list,
 * each item a paragraph that holds one link to "#id" with plain text.
 */
function entries(body: MarkdownBody): Entry[] {
  const [list] = body;
  if (list?.type !== "list") return [];
  return list.children.flatMap((item) => {
    const [paragraph] = item.children;
    const [link] = paragraph?.type === "paragraph" ? paragraph.children : [];
    if (link?.type !== "link") return [];
    const text = link.children.map((child) => (child.type === "text" ? child.value : "")).join("");
    return [{ id: link.url.slice(1), text }];
  });
}

const span = (className: string, children: ElementContent[], properties: Record<string, string> = {}): ElementContent => ({
  type: "element",
  tagName: "span",
  properties: { className: [className], ...properties },
  children,
});

export const contents = defineComponent({
  name: "contents",
  purpose: "Lists the top-level sections of the document with the page each one starts on.",
  form: "fenced",
  example: { fields: { title: "Contents" } },
  schema: {
    title: { kind: "text", required: false },
  },
  variants: ["leader-lines"],
  renderers: {
    html: {
      render: (content) => {
        const title = content.fields.title;
        const list: ElementContent = {
          type: "element",
          tagName: "ol",
          properties: { className: ["contents-list"] },
          children: entries(content.body).map(
            (entry): ElementContent => ({
              type: "element",
              tagName: "li",
              properties: { className: ["contents-entry"] },
              children: [
                {
                  type: "element",
                  tagName: "a",
                  properties: { className: ["contents-link"], href: `#${entry.id}` },
                  children: [
                    span("contents-text", [{ type: "text", value: entry.text }]),
                    span("contents-leader", []),
                    // Empty until the print step writes the page number (src/contents-pages.ts).
                    span("contents-page", [], { [PAGE_SLOT_ATTRIBUTE]: entry.id }),
                  ],
                },
              ],
            }),
          ),
        };
        return {
          type: "element",
          tagName: "nav",
          properties: { className: ["contents"] },
          children: [
            ...(title === undefined ? [] : [{ type: "element", tagName: "p", properties: { className: ["contents-title"] }, children: [{ type: "text", value: title }] } satisfies ElementContent]),
            list,
          ],
        };
      },
      css: {
        "leader-lines": `
.contents { margin: 0 0 var(--space-6); }
.contents-title { margin: 0 0 var(--space-3); font-family: var(--heading-family); font-size: var(--heading-size); font-weight: var(--heading-weight); line-height: var(--heading-line-height); letter-spacing: var(--heading-tracking); }
.contents-list { list-style: none; margin: 0; padding: 0; }
.contents-entry { margin: 0 0 var(--space-2); break-inside: avoid; }
.contents-link { display: flex; align-items: baseline; gap: var(--space-2); color: var(--ink); text-decoration: none; }
.contents-leader { flex: 1 1 auto; border-bottom: var(--line-weight) dotted var(--muted); }
.contents-page { font-variant-numeric: tabular-nums lining-nums; }
/* A browser window has no pages, so the HTML file shows only the linked entries: no leader, no page number. */
@media screen { .contents-leader, .contents-page { display: none; } }
`,
      },
    },
  },
});
