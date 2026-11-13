// Pele diagram to native shapes (folio #5, D37, D38). Spike code: one decision tree, one converter.
// 1. Pele renders the Mermaid source to SVG with its own layout, measured with the style's real font.
// 2. The converter reads that SVG and returns a DiagramSpec: one node shape per Pele node (with its
//    label as the shape's text), one text box per edge label and one freeform line per edge.
// Colours come from the CSS variables that Pele paints with, mapped to the style's diagram roles, so
// the shapes hold theme references only. NOTE.md lists the SVG elements this relies on and what it
// could not map; the converter reports each unmapped feature it meets.
import { DOMParser, type Element } from "@xmldom/xmldom";
import { render, type RenderResult } from "pele";
import { parseFontMetrics, WIDTH_SAFETY_FACTOR } from "pptx-ts/measure";
import { LINE_HEIGHT_RATIO, type ColourRole, type DiagramStyle, type Style } from "./style";
import type { Rect } from "./regions";
import type { DiagramEdge, DiagramLabel, DiagramNode, DiagramSpec, DiagramText, Point, ThemeColour } from "./writer";

type DiagramColour = "nodeFill" | "nodeLine" | "text" | "edge" | "labelFill";

// Pele paints with internal CSS variables (--_s ...) that default to public ones (--pele-surface ...).
// Each diagram colour role sets one public variable for the SVG render; the converter reads the
// internal name in fill and stroke attributes.
const PELE_VARS: Record<DiagramColour, { pub: string; internal: string }> = {
  labelFill: { pub: "--pele-bg", internal: "--_bg" },
  text: { pub: "--pele-fg", internal: "--_fg" },
  edge: { pub: "--pele-line", internal: "--_l" },
  nodeFill: { pub: "--pele-surface", internal: "--_s" },
  nodeLine: { pub: "--pele-border", internal: "--_b" },
};

/** Renders the Mermaid source with Pele, laid out with the advance widths of the style's diagram font. */
export async function renderPele(source: string, style: Style, idPrefix: string): Promise<RenderResult> {
  const d = style.diagram;
  const metrics = await parseFontMetrics(new Uint8Array(await Bun.file(style.fontFiles[d.font]).arrayBuffer()));
  // Pele passes a style bit set (bold, italic, mono); the spike has one regular face per role.
  // advanceWidthPt is linear in the size, so it measures in stage pixels when given pixels.
  // The safety factor is the one pptx-ts calibrated against PowerPoint line breaks (finding 16).
  const measurer = { width: (text: string, size: number) => metrics.advanceWidthPt(text, size) * WIDTH_SAFETY_FACTOR };
  return render(source, { idPrefix, measurer, fontFamily: style.fonts[d.font], fontSize: d.size });
}

/** Pele's SVG with the style's role values in its public colour variables, for the SVG render beside the slide. */
export function themePeleSvg(svg: string, style: Style): string {
  let out = svg;
  for (const [role, v] of Object.entries(PELE_VARS) as [DiagramColour, { pub: string }][]) {
    out = out.replace(new RegExp(`var\\(${v.pub},[^)]*\\)`), `var(${v.pub},#${style.colours[style.diagram[role]]})`);
  }
  return out;
}

export interface ConvertOptions {
  style: Style;
  /** The box on the stage (stage pixels) the diagram is fitted into, centred, never scaled up. */
  frame: Rect;
  pxPerInch: number;
  scheme: Record<ColourRole, ThemeColour>;
  name: string;
}

export interface Converted {
  spec: DiagramSpec;
  /** Each SVG feature met that has no native counterpart, with what the converter did instead. */
  unmapped: string[];
  /** Stage pixels per SVG unit. */
  scale: number;
}

const num = (el: Element, attr: string, fallback?: number): number => {
  const v = el.getAttribute(attr);
  if (v === null || v === "") {
    if (fallback === undefined) throw new Error(`<${el.tagName}> has no ${attr}`);
    return fallback;
  }
  return Number(v);
};
const classes = (el: Element) => (el.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);
const elements = (el: Element) => Array.from(el.childNodes).filter((n): n is Element => n.nodeType === 1);

// Path data: absolute M, L, H, V and C, the commands Pele writes for flowchart edges.
type Cmd = { c: string; v: number[] };
function pathCommands(d: string): Cmd[] {
  return Array.from(d.matchAll(/([A-Za-z])([^A-Za-z]*)/g)).map((m) => ({ c: m[1]!, v: (m[2]!.match(/-?\d*\.?\d+(?:e-?\d+)?/gi) ?? []).map(Number) }));
}

export function convertPeleSvg(svg: string, o: ConvertOptions): Converted {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const root = doc.documentElement!;
  const unmapped = new Set<string>();
  const handled = new Set<Element>();
  const take = (el: Element) => { handled.add(el); return el; };
  take(root);

  const [, , vw, vh] = (root.getAttribute("viewBox") ?? "").split(/\s+/).map(Number);
  if (!vw || !vh) throw new Error("Pele SVG has no viewBox");
  const rootStyle = root.getAttribute("style") ?? "";
  const fontPx = Number(/font:\s*([\d.]+)px/.exec(rootStyle)?.[1]);
  const radiusPx = Number(/--_r:var\(--pele-radius,([\d.]+)px\)/.exec(rootStyle)?.[1] ?? 0);
  if (!fontPx) throw new Error("Pele SVG root style has no font size");
  unmapped.add("root CSS letter-spacing, word-spacing, text-transform, direction: not mapped (Pele writes the defaults: normal, normal, none, ltr)");

  const s = Math.min(1, o.frame.w / vw, o.frame.h / vh);
  const ox = o.frame.x + (o.frame.w - vw * s) / 2, oy = o.frame.y + (o.frame.h - vh * s) / 2;
  const pt = (x: number, y: number): Point => ({ x: (ox + x * s) / o.pxPerInch, y: (oy + y * s) / o.pxPerInch });
  const len = (v: number) => (v * s) / o.pxPerInch;
  const toPt = (v: number) => (len(v) * 72);
  const d = o.style.diagram;

  // var(--_s) -> the diagram role that sets it -> the role's scheme colour.
  const colour = (value: string | null, where: string): ThemeColour => {
    const name = /^var\((--_[a-z]+)\)$/.exec(value ?? "")?.[1];
    const role = (Object.keys(PELE_VARS) as DiagramColour[]).find((k) => PELE_VARS[k].internal === name);
    if (!role) throw new Error(`${where}: paint ${value} is not one of the mapped Pele colour variables`);
    return o.scheme[d[role]];
  };
  const text = (el: Element, sizePx: number, lineStepPx: number | undefined): DiagramText => {
    take(el);
    const spans = elements(el).filter((t) => t.tagName === "tspan").map(take);
    const lines = spans.length ? spans.map((t) => t.textContent ?? "") : [el.textContent ?? ""];
    const ys = spans.map((t) => num(t, "y"));
    const step = ys.length > 1 ? ys[1]! - ys[0]! : (lineStepPx ?? sizePx * LINE_HEIGHT_RATIO);
    if (spans.length > 1) unmapped.add("text wrapping: Pele's wrapped lines (tspan) become one paragraph each; PowerPoint re-wraps only if a line no longer fits");
    unmapped.add("text baseline position (text y, tspan y): not mapped; the text is centred vertically and horizontally in its shape (text-anchor middle)");
    return { lines, colour: colour(el.getAttribute("fill") ?? "var(--_fg)", "text"), font: d.font, sizePt: toPt(sizePx), lineSpacingPt: toPt(step) };
  };

  const edges: DiagramEdge[] = [], labels: DiagramLabel[] = [], nodes: DiagramNode[] = [];
  let lineStepPx: number | undefined;
  for (const layer of elements(root)) {
    const kind = classes(layer)[0];
    if (kind === "pele-edges") {
      take(layer);
      if (layer.getAttribute("stroke-linecap") === "round") unmapped.add("stroke-linecap round: not mapped; PowerPoint lines keep the default flat cap");
      for (const g of elements(layer).filter((e) => classes(e).includes("pele-edge"))) {
        take(g);
        const paths = elements(g).filter((e) => e.tagName === "path");
        const body = paths.find((e) => !classes(e).includes("pele-marker"));
        const marker = paths.find((e) => classes(e).includes("pele-marker"));
        if (!body) continue;
        take(body);
        const cmds = pathCommands(body.getAttribute("d") ?? "");
        let cur = { x: 0, y: 0 };
        let start: Point | undefined;
        const steps: DiagramEdge["steps"] = [];
        for (const { c, v } of cmds) {
          if (c === "M") { cur = { x: v[0]!, y: v[1]! }; start = pt(cur.x, cur.y); }
          else if (c === "L" || c === "H" || c === "V") {
            cur = c === "L" ? { x: v[0]!, y: v[1]! } : c === "H" ? { x: v[0]!, y: cur.y } : { x: cur.x, y: v[0]! };
            steps.push({ kind: "line", to: pt(cur.x, cur.y) });
          } else if (c === "C") {
            cur = { x: v[4]!, y: v[5]! };
            steps.push({ kind: "cubic", c1: pt(v[0]!, v[1]!), c2: pt(v[2]!, v[3]!), to: pt(cur.x, cur.y) });
          } else {
            unmapped.add(`path command ${c}: not mapped; drawn as a straight line to its end point`);
            if (v.length >= 2) { cur = { x: v.at(-2)!, y: v.at(-1)! }; steps.push({ kind: "line", to: pt(cur.x, cur.y) }); }
          }
        }
        if (!start || steps.length === 0) throw new Error("edge path has no move and no segment");
        let arrowEnd = false;
        if (marker) {
          take(marker);
          // Pele stops the line short of the target and draws the arrow head as a filled path whose
          // first point is the tip. The line end arrow sits on the line's last point, so the last
          // step is extended to that tip.
          const tip = pathCommands(marker.getAttribute("d") ?? "")[0]!.v;
          const last = steps[steps.length - 1]!;
          last.to = pt(tip[0]!, tip[1]!);
          arrowEnd = true;
          unmapped.add("arrow head marker (filled path class pele-marker): mapped to a triangle line end; its size is PowerPoint's, not Pele's");
        }
        edges.push({ start, steps, colour: colour(layer.getAttribute("stroke"), "edge stroke"), widthPt: toPt(num(body, "stroke-width", num(layer, "stroke-width", 1))), arrowEnd });
      }
    } else if (kind === "pele-edge-labels") {
      take(layer);
      const sizePx = num(layer, "font-size", fontPx);
      for (const g of elements(layer).filter((e) => classes(e).includes("pele-edge-label"))) {
        take(g);
        const rect = elements(g).find((e) => e.tagName === "rect");
        const t = elements(g).find((e) => e.tagName === "text");
        if (!rect || !t) continue;
        take(rect);
        if (num(rect, "rx", 0) > 0) unmapped.add("edge label background corner radius (rect rx): not mapped; the label text box is a plain rectangle");
        const p0 = pt(num(rect, "x"), num(rect, "y"));
        labels.push({ box: { ...p0, w: len(num(rect, "width")), h: len(num(rect, "height")) }, fill: colour(rect.getAttribute("fill"), "edge label fill"), text: text(t, sizePx, undefined) });
      }
    } else if (kind === "pele-nodes") {
      take(layer);
      for (const g of elements(layer).filter((e) => classes(e).includes("pele-node"))) {
        take(g);
        const tf = g.getAttribute("transform") ?? "";
        const m = /^translate\(([-\d.]+),([-\d.]+)\)$/.exec(tf);
        if (!m && tf) unmapped.add(`node transform "${tf}": only translate() is mapped; node placed without it`);
        const tx = m ? Number(m[1]) : 0, ty = m ? Number(m[2]) : 0;
        const rect = elements(g).find((e) => e.tagName === "rect");
        const label = elements(g).find((e) => e.tagName === "text");
        if (!rect || !label) continue; // other node shapes stay unhandled and are listed below
        take(rect);
        const rx = rect.getAttribute("rx") !== null ? num(rect, "rx") : /rx:var\(--_r\)/.test(rect.getAttribute("style") ?? "") ? radiusPx : 0;
        const box = { ...pt(tx + num(rect, "x"), ty + num(rect, "y")), w: len(num(rect, "width")), h: len(num(rect, "height")) };
        const t = text(label, fontPx, lineStepPx);
        nodes.push({ box, radius: len(rx), fill: colour(rect.getAttribute("fill"), "node fill"), line: colour(rect.getAttribute("stroke"), "node stroke"), lineWidthPt: toPt(num(rect, "stroke-width", 1)), text: t });
      }
    }
  }
  // Single-line nodes take the line step of the wrapped ones, so every node has the same spacing.
  const step = nodes.find((n) => n.text.lines.length > 1)?.text.lineSpacingPt;
  if (step) for (const n of nodes) n.text.lineSpacingPt = step;
  if (s < 1) unmapped.add(`diagram scaled by ${s.toFixed(3)} to fit the frame: text sizes shrink with it`);

  const walk = (el: Element) => { for (const c of elements(el)) { if (!handled.has(c)) unmapped.add(`element <${c.tagName}${c.getAttribute("class") ? ` class="${c.getAttribute("class")}"` : ""}>: not mapped, left out`); walk(c); } };
  walk(root);
  return { spec: { kind: "diagram", name: o.name, edges, labels, nodes }, unmapped: [...unmapped], scale: s };
}
