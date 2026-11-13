import rehypeStringify from "rehype-stringify";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";

// D16: unified and remark, so later tickets can add generic directives.
// remark-rehype drops raw HTML by default; rejecting it is ticket #13.
const markdownToHtml = unified().use(remarkParse).use(remarkRehype).use(rehypeStringify);

// Minimal print CSS: page size and margins only. Styles and roles are ticket #9.
const PAGE_CSS = `
@page { size: A4 portrait; margin: 20mm; }
body { margin: 0; font-family: serif; }
`;

/** Turns a Markdown document source into a complete HTML page. */
export async function renderDocument(markdown: string): Promise<string> {
  const body = String(await markdownToHtml.process(markdown));
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>${PAGE_CSS}</style>
</head>
<body>
${body}
</body>
</html>
`;
}
