import type { Nodes, Paragraph, Root, RootContent } from "mdast";
import remarkDirective from "remark-directive";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { FolioError } from "../errors";
import { findRawHtml, formatRawHtml, type RawHtmlPlace } from "../raw-html";
import { checkFields, formatProblem, type LocatedProblem, type SourceLocation } from "./check";
import type { ComponentNode, MarkdownBody } from "./definition";
import { fencedComponent } from "./fenced-block";
import { componentOfForm, namesOfForm } from "./index";

// D16: components that hold text are named blocks with attributes
// (:::callout{type="warning"} ... :::), parsed with generic directives.
const parser = unified().use(remarkParse).use(remarkDirective);

/**
 * Parses a document source, rejects raw HTML (D15) and checks every named
 * block and fenced component block against its component's schema (D17).
 * Returns the Markdown tree with each block replaced by a checked component,
 * or throws one SourceCheckError with every problem.
 */
export function parseSource(markdown: string, file: string): Root {
  const tree = parser.parse(markdown);
  // Before the replacement below: a checked component no longer exposes its body as children.
  const rawHtml = findRawHtml(tree, file);
  const problems: LocatedProblem[] = [];
  replaceChildren(tree, markdown, file, problems);
  if (problems.length > 0 || rawHtml.length > 0) throw new SourceCheckError(problems, rawHtml);
  return tree;
}

/** Fails a build. Its message holds one line per problem, in source order. */
export class SourceCheckError extends FolioError {
  constructor(problems: readonly LocatedProblem[], rawHtml: readonly RawHtmlPlace[]) {
    const lines = [...problems.map((p) => ({ line: p.line, text: formatProblem(p) })), ...rawHtml.map((p) => ({ line: p.line, text: formatRawHtml(p) }))];
    super(lines.sort((a, b) => a.line - b.line).map((l) => l.text).join("\n"));
  }
}

function replaceChildren(node: Nodes, markdown: string, file: string, problems: LocatedProblem[]): void {
  if (!("children" in node)) return;
  // Each replacement below is valid where the original node stood.
  const children = node.children as RootContent[];
  children.forEach((child, i) => {
    replaceChildren(child, markdown, file, problems);
    children[i] = replace(child, markdown, file, problems);
  });
}

function replace(node: RootContent, markdown: string, file: string, problems: LocatedProblem[]): RootContent {
  switch (node.type) {
    case "containerDirective": {
      const at: SourceLocation = { file, line: node.position?.start.line ?? 1 };
      const definition = componentOfForm("named-block", node.name);
      if (definition === undefined) {
        problems.push({ ...at, component: node.name, reason: `unknown component (known: ${namesOfForm("named-block").join(", ")})` });
        return node;
      }
      const [first, ...rest] = node.children;
      const hasLabel = first?.type === "paragraph" && first.data?.directiveLabel === true;
      if (hasLabel) problems.push({ ...at, component: node.name, field: "label", reason: "a named block takes no [label]" });
      const checked = checkFields(definition, node.attributes ?? {});
      if (!checked.ok) {
        problems.push(...checked.problems.map((p) => ({ ...at, ...p })));
        return node;
      }
      const body: MarkdownBody = hasLabel ? rest : node.children;
      const component: ComponentNode = { type: "folioComponent", name: node.name, content: { fields: checked.values, body }, position: node.position };
      return component;
    }
    // A fenced block names a component only when its tag is a fenced
    // component's name; any other tag stays an ordinary code block.
    case "code": {
      const definition = node.lang ? componentOfForm("fenced", node.lang) : undefined;
      return definition === undefined ? node : fencedComponent(node, definition, file, problems);
    }
    // Only the block form names a component. A colon in prose such as "Note:this"
    // parses as a text directive; it goes back to the text the author wrote.
    case "textDirective":
      return { type: "text", value: sourceText(node, markdown), position: node.position };
    case "leafDirective": {
      const paragraph: Paragraph = { type: "paragraph", children: [{ type: "text", value: sourceText(node, markdown) }], position: node.position };
      return paragraph;
    }
    default:
      return node;
  }
}

function sourceText(node: RootContent, markdown: string): string {
  return markdown.slice(node.position?.start.offset ?? 0, node.position?.end.offset ?? 0);
}
