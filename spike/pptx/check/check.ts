// Check for folio #2 (and the folio #1 theme checks it folds in).
// Runs the one build command into a temp folder, renders the HTML with Chrome, unzips each
// .pptx and asserts on the package XML. Expected values come from the style files, the
// content files, the region definition (src/regions.ts) and the role tables below, never
// from the library output.
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { unzipSync, strFromU8 } from "fflate";
import { DOMParser, type Element, type Document } from "@xmldom/xmldom";
import { DATA_FRAMES, DATA_LAYOUTS, DATA_LAYOUT_NAMES, LAYOUTS, LAYOUT_NAMES, STAGE, type Rect, type Region } from "../src/regions";

const NS = {
  a: "http://schemas.openxmlformats.org/drawingml/2006/main",
  p: "http://schemas.openxmlformats.org/presentationml/2006/main",
  rel: "http://schemas.openxmlformats.org/package/2006/relationships",
  c: "http://schemas.openxmlformats.org/drawingml/2006/chart",
  r: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  ss: "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
};
// The four content layouts and the two data slide layouts (folio #4), by name.
const ALL_LAYOUTS: Record<string, readonly Region[]> = { ...LAYOUTS, ...DATA_LAYOUTS };
const ALL_LAYOUT_NAMES = [...LAYOUT_NAMES, ...DATA_LAYOUT_NAMES];

// The contract: which colour role fills which theme slot (folio #1).
const SLOT_ROLE = {
  dk1: "ink", lt1: "paper", dk2: "panelText", lt2: "panel",
  accent1: "accent", accent2: "muted", accent3: "line",
  accent4: "positive", accent5: "negative", accent6: "warning",
  hlink: "accent", folHlink: "muted",
} as const;
// The scheme colour a slide uses for a role, through the default colour map (bg1->lt1, tx1->dk1, bg2->lt2, tx2->dk2).
const ROLE_SCHEME: Record<string, string> = {
  ink: "tx1", paper: "bg1", panelText: "tx2", panel: "bg2",
  accent: "accent1", muted: "accent2", line: "accent3", positive: "accent4", negative: "accent5", warning: "accent6",
};
// DrawingML theme font references.
const FONT_REF: Record<string, string> = { heading: "+mj-lt", body: "+mn-lt" };
// PowerPoint placeholder type per region kind.
const PH_TYPE: Record<Region["kind"], string> = { title: "title", body: "body", picture: "pic" };
const EMU_PER_POINT = 12700;
// D42 contract (folio #3): line height is 1.2 times the font size in both renderers.
const LINE_HEIGHT_RATIO = 1.2;
// Embedded OpenType header: Version at byte 8, MagicNumber 0x504C at byte 34 (little-endian).
const EOT_VERSION = 0x00020001, EOT_MAGIC = 0x504c;
// Content slides (from content/<style>.json, also in the HTML), then the table and chart slides.
const SLIDE_COUNT = 4;
const DATA_SLIDE_LAYOUTS = ["dataTable", "dataChart", "dataDiagram"] as const;
// folio #5: the diagram source. The check reads its labels and edges from the Mermaid text itself.
const DIAGRAM_SOURCE = "diagrams/decision.mmd";

// Office 2013+ default theme palette (dk1/lt1 are sysClr windowText/window).
const OFFICE_DEFAULT: Record<string, string> = {
  dk1: "000000", lt1: "FFFFFF", dk2: "44546A", lt2: "E7E6E6",
  accent1: "4472C4", accent2: "ED7D31", accent3: "A5A5A5", accent4: "FFC000",
  accent5: "5B9BD5", accent6: "70AD47", hlink: "0563C1", folHlink: "954F72",
};

let failures = 0;
function expect(ok: boolean, msg: string) {
  if (!ok) { console.log(`FAIL ${msg}`); failures++; } else console.log(`ok   ${msg}`);
}

type Pkg = Record<string, Uint8Array>;
const parse = (s: string, mime = "text/xml") => new DOMParser().parseFromString(s, mime as "text/xml");
const xml = (pkg: Pkg, part: string): Document => {
  const bytes = pkg[part];
  if (!bytes) throw new Error(`missing part ${part}`);
  return parse(strFromU8(bytes));
};
const all = (node: Document | Element, ns: string, tag: string): Element[] => Array.from(node.getElementsByTagNameNS(ns, tag));
const first = (node: Document | Element, ns: string, tag: string): Element | undefined => all(node, ns, tag)[0];
const one = (node: Document | Element, ns: string, tag: string): Element => {
  const found = all(node, ns, tag);
  if (found.length !== 1) throw new Error(`expected one ${tag}, found ${found.length}`);
  return found[0]!;
};
const relTargets = (pkg: Pkg, relsPart: string, typeSuffix: string): string[] =>
  all(xml(pkg, relsPart), NS.rel, "Relationship")
    .filter((r) => r.getAttribute("Type")!.endsWith(`/${typeSuffix}`))
    .map((r) => r.getAttribute("Target")!);
const resolve = (fromDir: string, target: string) => {
  // An absolute target is a part name from the package root (pptx-ts writes chart targets this way).
  if (target.startsWith("/")) return target.slice(1);
  const parts = fromDir.split("/");
  for (const seg of target.split("/")) seg === ".." ? parts.pop() : parts.push(seg);
  return parts.join("/");
};
const relsOf = (part: string) => part.replace(/([^/]+)$/, "_rels/$1.rels");
const dirOf = (part: string) => part.slice(0, part.lastIndexOf("/"));
const partsMatching = (pkg: Pkg, re: RegExp) => Object.keys(pkg).filter((p) => re.test(p)).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));

interface Ph { el: Element; type: string; idx: string; text: string; xfrm: string }
function placeholders(doc: Document): Ph[] {
  return [...all(doc, NS.p, "sp"), ...all(doc, NS.p, "pic")].flatMap((el) => {
    const ph = first(el, NS.p, "ph");
    if (!ph) return [];
    const off = first(el, NS.a, "off");
    const ext = first(el, NS.a, "ext");
    return [{
      el,
      type: ph.getAttribute("type") || "obj",
      idx: ph.getAttribute("idx") || "0",
      text: all(el, NS.a, "t").map((t) => t.textContent ?? "").join(""),
      xfrm: off && ext ? `${off.getAttribute("x")},${off.getAttribute("y")},${ext.getAttribute("cx")},${ext.getAttribute("cy")}` : "(none)",
    }];
  });
}

// Family name (name ID 1, Windows Unicode) from a TrueType file's name table.
function fontFamily(path: string): string {
  const buf = readFileSync(path);
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const tables = v.getUint16(4);
  for (let i = 0; i < tables; i++) {
    const rec = 12 + i * 16;
    if (buf.toString("latin1", rec, rec + 4) !== "name") continue;
    const at = v.getUint32(rec + 8);
    const count = v.getUint16(at + 2);
    const strings = at + v.getUint16(at + 4);
    for (let j = 0; j < count; j++) {
      const r = at + 6 + j * 12;
      if (v.getUint16(r) === 3 && v.getUint16(r + 2) === 1 && v.getUint16(r + 6) === 1) {
        const len = v.getUint16(r + 8), off = strings + v.getUint16(r + 10);
        return Buffer.from(buf.subarray(off, off + len)).swap16().toString("utf16le");
      }
    }
  }
  return "(no family name)";
}

function pngSize(path: string): { w: number; h: number } {
  const b = readFileSync(path);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

// Expected placeholder idx per region: title 0, others count up from 1 in region order.
function expectedIdx(regions: readonly Region[]): string[] {
  let next = 1;
  return regions.map((r) => (r.kind === "title" ? "0" : String(next++)));
}

function checkStyleFile(stylePath: string, style: any) {
  for (const role of ["heading", "body"]) {
    const file = join(dirname(stylePath), style.fontFiles[role]);
    expect(existsSync(file), `${stylePath} ${role} font file exists: ${file}`);
    expect(existsSync(join(dirname(file), "OFL.txt")), `licence text sits next to ${file}`);
    const family = fontFamily(file);
    expect(family === style.fonts[role], `${role} font file family "${family}" = style font "${style.fonts[role]}"`);
  }
}

function checkTheme(pkg: Pkg, style: any): string {
  const masterRels = relTargets(pkg, "ppt/slideMasters/_rels/slideMaster1.xml.rels", "theme");
  expect(masterRels.length === 1, `slide master links one theme`);
  const themePart = resolve("ppt/slideMasters", masterRels[0]!);
  const theme = xml(pkg, themePart);
  const scheme = one(theme, NS.a, "clrScheme");
  const bad: string[] = [];
  for (const [slot, role] of Object.entries(SLOT_ROLE)) {
    const want = style.colours[role].toUpperCase();
    const slotEl = first(scheme, NS.a, slot);
    const got = (slotEl && first(slotEl, NS.a, "srgbClr")?.getAttribute("val")?.toUpperCase()) ?? "(no srgbClr)";
    if (got !== want || got === OFFICE_DEFAULT[slot]) bad.push(`${slot}=${got} want ${role}=${want}`);
  }
  expect(bad.length === 0, `theme: all 12 colour slots hold the style role values, none the Office default ${bad.join("; ")}`);
  const major = first(one(theme, NS.a, "majorFont"), NS.a, "latin")?.getAttribute("typeface");
  const minor = first(one(theme, NS.a, "minorFont"), NS.a, "latin")?.getAttribute("typeface");
  expect(major === style.fonts.heading && minor === style.fonts.body, `theme fonts: major "${major}", minor "${minor}" = style heading/body`);
  return strFromU8(pkg[themePart]!);
}

/** Returns a geometry signature per layout, to compare across styles. */
function checkDeck(name: string, pptxPath: string, style: any, content: any, data: any): string {
  console.log(`\n# ${name}.pptx`);
  const pkg: Pkg = unzipSync(new Uint8Array(readFileSync(pptxPath)));
  checkTheme(pkg, style);

  // Font embedding (D42): both style fonts are listed and stored as EOT font data.
  const embedded = all(xml(pkg, "ppt/presentation.xml"), NS.p, "embeddedFont").map((e) => first(e, NS.p, "font")?.getAttribute("typeface"));
  expect(embedded.length === 2 && embedded.includes(style.fonts.heading) && embedded.includes(style.fonts.body), `presentation lists the embedded fonts ${embedded.join(", ")}`);
  const fontParts = partsMatching(pkg, /^ppt\/fonts\/font\d+\.fntdata$/);
  const eot = fontParts.filter((p) => { const v = new DataView(pkg[p]!.buffer, pkg[p]!.byteOffset); return v.getUint32(8, true) === EOT_VERSION && v.getUint16(34, true) === EOT_MAGIC; });
  expect(fontParts.length === 2 && eot.length === 2, `${fontParts.length} embedded font parts, ${eot.length} of them EOT`);

  // Stage to slide: the slide has the stage's aspect ratio; one stage pixel = sldSz.cx / 1920 EMU.
  const sldSz = one(xml(pkg, "ppt/presentation.xml"), NS.p, "sldSz");
  const cx = Number(sldSz.getAttribute("cx")), cy = Number(sldSz.getAttribute("cy"));
  expect(cx * STAGE.h === cy * STAGE.w, `slide size ${cx}x${cy} EMU has the ${STAGE.w}x${STAGE.h} stage ratio`);
  const emuPerPx = cx / STAGE.w;
  const ptPerPx = emuPerPx / EMU_PER_POINT;

  const masters = partsMatching(pkg, /^ppt\/slideMasters\/slideMaster\d+\.xml$/);
  expect(masters.length === 1 && all(xml(pkg, "ppt/presentation.xml"), NS.p, "sldMasterId").length === 1, `one slide master`);
  const layoutParts = partsMatching(pkg, /^ppt\/slideLayouts\/slideLayout\d+\.xml$/);
  const slideParts = partsMatching(pkg, /^ppt\/slides\/slide\d+\.xml$/);

  // Theme reference rule (D44 b): layout and slide parts name no literal colour and no font family.
  const literalColours: string[] = [], literalFonts: string[] = [];
  const chartParts = partsMatching(pkg, /^ppt\/charts\/chart\d+\.xml$/);
  for (const part of [...layoutParts, ...slideParts, ...chartParts]) {
    const doc = xml(pkg, part);
    for (const tag of ["srgbClr", "sysClr", "scrgbClr", "hslClr", "prstClr"]) for (const el of all(doc, NS.a, tag)) literalColours.push(`${part}:${tag}=${el.getAttribute("val")}`);
    for (const tag of ["latin", "ea", "cs", "sym"]) for (const el of all(doc, NS.a, tag)) {
      const face = el.getAttribute("typeface") ?? "";
      if (!face.startsWith("+")) literalFonts.push(`${part}:${tag}=${face}`);
    }
  }
  expect(literalColours.length === 0, `layout, slide and chart parts (${chartParts.length} chart) hold no literal colour ${literalColours.slice(0, 5).join(" ")}`);
  expect(literalFonts.length === 0, `layout, slide and chart parts hold no literal font name, only theme refs ${literalFonts.slice(0, 5).join(" ")}`);

  // Layouts: each named layout of the region definition, with one placeholder per region.
  const layoutByName = new Map<string, string>();
  for (const part of layoutParts) layoutByName.set(one(xml(pkg, part), NS.p, "cSld").getAttribute("name")!, part);
  const masterLayoutIds = new Set(all(xml(pkg, masters[0]!), NS.p, "sldLayoutId").map((e) => e.getAttribute("r:id")));
  const masterLayouts = all(xml(pkg, relsOf(masters[0]!)), NS.rel, "Relationship")
    .filter((r) => masterLayoutIds.has(r.getAttribute("Id"))).map((r) => resolve("ppt/slideMasters", r.getAttribute("Target")!));
  const signature: string[] = [];
  for (const layout of ALL_LAYOUT_NAMES) {
    const part = layoutByName.get(layout);
    expect(!!part && masterLayouts.includes(part), `layout "${layout}" exists and the master lists it (${part})`);
    if (!part) continue;
    const doc = xml(pkg, part);
    const bgClr = first(first(doc, NS.p, "bg") ?? doc, NS.a, "schemeClr")?.getAttribute("val");
    expect(bgClr === ROLE_SCHEME.paper, `${layout}: background is theme colour ${bgClr}, want ${ROLE_SCHEME.paper} (paper)`);
    const phs = placeholders(doc);
    const regions = ALL_LAYOUTS[layout]!;
    expect(phs.length === regions.length, `${layout}: ${phs.length} placeholders for ${regions.length} regions`);
    const idxs = expectedIdx(regions);
    for (const [i, r] of regions.entries()) {
      const ph = phs.find((p) => p.type === PH_TYPE[r.kind] && p.idx === idxs[i]);
      const want = [r.x, r.y, r.w, r.h].map((v) => Math.round(v * emuPerPx)).join(",");
      const problems: string[] = [];
      if (!ph) { expect(false, `${layout}.${r.name}: placeholder type=${PH_TYPE[r.kind]} idx=${idxs[i]} missing`); continue; }
      if (ph.xfrm !== want) problems.push(`frame ${ph.xfrm} want ${want}`);
      if (r.kind === "picture") {
        const geom = first(ph.el, NS.a, "prstGeom");
        const adj = geom && first(geom, NS.a, "gd")?.getAttribute("fmla");
        const wantAdj = `val ${Math.round((style.radius / Math.min(r.w, r.h)) * 100000)}`;
        if (geom?.getAttribute("prst") !== "roundRect" || adj !== wantAdj) problems.push(`geometry ${geom?.getAttribute("prst")} ${adj}, want roundRect ${wantAdj} (radius ${style.radius}px)`);
      } else {
        const t = style.text[r.role];
        const rpr = first(first(ph.el, NS.a, "lstStyle")!, NS.a, "defRPr");
        const sz = rpr?.getAttribute("sz"), clr = rpr && first(rpr, NS.a, "schemeClr")?.getAttribute("val"), face = rpr && first(rpr, NS.a, "latin")?.getAttribute("typeface");
        const wantSz = String(Math.round(t.size * ptPerPx * 100));
        if (sz !== wantSz) problems.push(`sz ${sz} want ${wantSz} (${t.size}px)`);
        if (clr !== ROLE_SCHEME[t.colour]) problems.push(`colour ${clr} want ${ROLE_SCHEME[t.colour]} (${t.colour})`);
        if (face !== FONT_REF[t.font]) problems.push(`font ${face} want ${FONT_REF[t.font]} (${t.font})`);
        const lnSpc = first(ph.el, NS.a, "lnSpc");
        const spc = lnSpc && first(lnSpc, NS.a, "spcPts")?.getAttribute("val");
        const wantSpc = String(Math.round(t.size * LINE_HEIGHT_RATIO * ptPerPx * 100));
        if (spc !== wantSpc) problems.push(`line spacing spcPts ${spc} want ${wantSpc}`);
        if (!first(ph.el, NS.a, "noAutofit")) problems.push("no a:noAutofit");
      }
      expect(problems.length === 0, `${layout}.${r.name}: placeholder type=${ph.type} idx=${ph.idx} on the region frame${r.kind === "picture" ? ", style radius" : ", role size, scheme colour, font ref, line spacing in points, autofit off"} ${problems.join("; ")}`);
      signature.push(`${layout}.${r.name}:${ph.type}:${ph.idx}:${ph.xfrm}`);
    }
  }

  // Slides: the content's slides in order, all text in placeholders of the slide's layout.
  const wantSlides = SLIDE_COUNT + DATA_SLIDE_LAYOUTS.length;
  expect(slideParts.length === wantSlides && content.slides.length === SLIDE_COUNT, `${slideParts.length} slides (content has ${content.slides.length}, plus table, chart and diagram), want ${wantSlides}`);
  for (const [i, part] of slideParts.slice(0, SLIDE_COUNT).entries()) {
    const want = content.slides[i];
    const layoutPart = resolve(dirOf(part), relTargets(pkg, relsOf(part), "slideLayout")[0]!);
    const layoutName = one(xml(pkg, layoutPart), NS.p, "cSld").getAttribute("name");
    expect(layoutName === want.layout, `slide ${i + 1} uses layout "${layoutName}", content says "${want.layout}"`);
    const doc = xml(pkg, part);
    const loose = [...all(doc, NS.p, "sp"), ...all(doc, NS.p, "pic")].filter((el) => !first(el, NS.p, "ph"));
    expect(loose.length === 0, `slide ${i + 1}: no loose shapes or text boxes (${loose.length} without a placeholder)`);
    const slidePh = placeholders(doc);
    const layoutPh = placeholders(xml(pkg, layoutPart));
    const regions = LAYOUTS[want.layout as keyof typeof LAYOUTS];
    const idxs = expectedIdx(regions);
    for (const [j, r] of regions.entries()) {
      const s = slidePh.find((p) => p.type === PH_TYPE[r.kind] && p.idx === idxs[j]);
      const defined = !!layoutPh.find((l) => l.type === s?.type && l.idx === s?.idx);
      if (r.kind === "picture") {
        const isPic = s?.el.localName === "pic" && !!first(s.el, NS.a, "blip");
        const inherits = !!s && !first(s.el, NS.a, "prstGeom");
        expect(isPic && defined && inherits, `slide ${i + 1}.${r.name}: picture fills the layout's pic placeholder idx=${s?.idx} and inherits its geometry`);
      } else {
        expect(!!s && defined && s.text === want.text[r.name], `slide ${i + 1}.${r.name}: content text sits in layout placeholder type=${s?.type} idx=${s?.idx}`);
        const t = style.text[r.role];
        const lnSpc = s && first(s.el, NS.a, "lnSpc");
        const spc = lnSpc && first(lnSpc, NS.a, "spcPts")?.getAttribute("val");
        expect(spc === String(Math.round(t.size * LINE_HEIGHT_RATIO * ptPerPx * 100)) && !!s && !!first(s.el, NS.a, "noAutofit"), `slide ${i + 1}.${r.name}: line spacing ${spc} hundredths of a point, autofit off`);
      }
    }
  }
  checkDataSlides(pkg, slideParts.slice(SLIDE_COUNT), style, data, emuPerPx);
  return signature.join("\n");
}

// ---- Data slides (folio #4): native table and native bar chart with an embedded workbook.

/** Resolves a scheme colour on a slide or chart to its hex value: colour map of the master, then the theme slot. */
function schemeResolver(pkg: Pkg): (val: string | null | undefined) => string {
  const clrMap = one(xml(pkg, "ppt/slideMasters/slideMaster1.xml"), NS.p, "clrMap");
  const scheme = one(xml(pkg, "ppt/theme/theme1.xml"), NS.a, "clrScheme");
  return (val) => {
    if (!val) return "(none)";
    const slot = clrMap.getAttribute(val) || val;
    const slotEl = first(scheme, NS.a, slot);
    return (slotEl && first(slotEl, NS.a, "srgbClr")?.getAttribute("val")?.toUpperCase()) ?? `(unresolved ${val})`;
  };
}
/** The scheme colour of the first a:solidFill directly under el (not inside nested borders or runs). */
const directFill = (el: Element | undefined) => {
  const fill = el && Array.from(el.childNodes).find((n): n is Element => (n as Element).localName === "solidFill");
  return fill && first(fill, NS.a, "schemeClr")?.getAttribute("val");
};
const frameOf = (el: Element) => {
  const off = first(el, NS.a, "off"), ext = first(el, NS.a, "ext");
  return `${off?.getAttribute("x")},${off?.getAttribute("y")},${ext?.getAttribute("cx")},${ext?.getAttribute("cy")}`;
};
const emuFrame = (r: Rect, emuPerPx: number) => [r.x, r.y, r.w, r.h].map((v) => Math.round(v * emuPerPx)).join(",");

// ---- Diagram slide (folio #5): the Pele diagram as one group of native shapes.

/** Node labels (by id), edge labels and the edge count of a Mermaid flowchart, read from the source text. */
function diagramSource(src: string) {
  const nodes = new Map<string, string>();
  const edgeLabels: string[] = [];
  let edges = 0;
  for (const line of src.split("\n").slice(1)) {
    for (const m of line.matchAll(/(\w+)\s*(?:\[([^\]]+)\]|\(([^)]+)\))/g)) nodes.set(m[1]!, (m[2] ?? m[3])!);
    for (const m of line.matchAll(/\|([^|]+)\|/g)) edgeLabels.push(m[1]!);
    if (line.includes("-->")) edges++;
  }
  return { nodeLabels: [...nodes.values()], edgeLabels, edges };
}

const kids = (el: Element, ns: string, tag: string) => Array.from(el.childNodes).filter((n): n is Element => (n as Element).namespaceURI === ns && (n as Element).localName === tag);
// A shape's text: its paragraphs joined by one space (Pele wraps long labels into lines).
const shapeText = (sp: Element) => all(sp, NS.a, "p").map((p) => all(p, NS.a, "t").map((t) => t.textContent ?? "").join("")).filter(Boolean).join(" ");

function checkDiagramSlide(pkg: Pkg, part: string, style: any, emuPerPx: number) {
  const hex = schemeResolver(pkg);
  const role = (r: string) => style.colours[r].toUpperCase();
  const d = style.diagram;
  const want = diagramSource(readFileSync(DIAGRAM_SOURCE, "utf8"));
  const doc = xml(pkg, part);
  const tree = one(doc, NS.p, "spTree");

  // Criterion 1: one group, no picture, nothing else on the slide but the title placeholder.
  const groups = kids(tree, NS.p, "grpSp");
  const others = Array.from(tree.childNodes).filter((n): n is Element => n.nodeType === 1 && !["nvGrpSpPr", "grpSpPr", "grpSp"].includes((n as Element).localName!) && !first(n as Element, NS.p, "ph"));
  expect(groups.length === 1 && others.length === 0, `diagram slide holds ${groups.length} group (p:grpSp), want 1, and ${others.length} other shapes besides the title placeholder`);
  expect(all(doc, NS.p, "pic").length === 0 && all(doc, NS.p, "graphicFrame").length === 0 && all(doc, NS.a, "blip").length === 0, `diagram slide holds no picture (p:pic, a:blip) and no graphic frame`);
  if (groups.length !== 1) return;
  const group = groups[0]!;
  const members = Array.from(group.childNodes).filter((n): n is Element => n.nodeType === 1 && !["nvGrpSpPr", "grpSpPr"].includes((n as Element).localName!));
  const spPr = (sp: Element) => kids(sp, NS.p, "spPr")[0]!;
  const lnOf = (sp: Element) => kids(spPr(sp), NS.a, "ln")[0];
  const isLine = (sp: Element) => !!first(spPr(sp), NS.a, "custGeom") && kids(spPr(sp), NS.a, "noFill").length === 1 && shapeText(sp) === "";
  const isNode = (sp: Element) => ["rect", "roundRect"].includes(first(spPr(sp), NS.a, "prstGeom")?.getAttribute("prst") ?? "") && !!directFill(spPr(sp)) && !!directFill(lnOf(sp)) && shapeText(sp) !== "";
  const isLabel = (sp: Element) => first(spPr(sp), NS.a, "prstGeom")?.getAttribute("prst") === "rect" && !!directFill(spPr(sp)) && !directFill(lnOf(sp)) && shapeText(sp) !== "";
  const lines = members.filter((m) => m.localName === "sp" && isLine(m));
  const nodes = members.filter((m) => m.localName === "sp" && isNode(m));
  const labels = members.filter((m) => m.localName === "sp" && isLabel(m));
  expect(lines.length + nodes.length + labels.length === members.length, `every group member is a node shape, a text box or a line (${members.length} members: ${nodes.length} nodes, ${labels.length} text boxes, ${lines.length} lines)`);
  expect(nodes.length === want.nodeLabels.length && labels.length === want.edgeLabels.length && lines.length === want.edges, `group counts follow ${DIAGRAM_SOURCE}: ${nodes.length}/${want.nodeLabels.length} nodes, ${labels.length}/${want.edgeLabels.length} edge labels, ${lines.length}/${want.edges} edges`);

  // Criterion 2: every label of the source is slide text.
  const sorted = (a: string[]) => JSON.stringify([...a].sort());
  expect(sorted(nodes.map(shapeText)) === sorted(want.nodeLabels), `node shape text equals the source node labels ${sorted(nodes.map(shapeText))}`);
  expect(sorted(labels.map(shapeText)) === sorted(want.edgeLabels), `text box text equals the source edge labels ${sorted(labels.map(shapeText))}`);
  const slideText = all(doc, NS.a, "p").map((p) => all(p, NS.a, "t").map((t) => t.textContent ?? "").join("")).join(" ");
  const missing = [...want.nodeLabels, ...want.edgeLabels].filter((l) => !slideText.includes(l));
  expect(missing.length === 0, `all ${want.nodeLabels.length + want.edgeLabels.length} source labels appear in the slide text ${missing.join(", ")}`);

  // Criterion 3: fills and line colours resolve through the theme to the style's diagram roles.
  const problems: string[] = [];
  for (const n of nodes) {
    if (hex(directFill(spPr(n))) !== role(d.nodeFill)) problems.push(`node "${shapeText(n)}" fill ${hex(directFill(spPr(n)))} want ${role(d.nodeFill)} (${d.nodeFill})`);
    if (hex(directFill(lnOf(n))) !== role(d.nodeLine)) problems.push(`node "${shapeText(n)}" outline ${hex(directFill(lnOf(n)))} want ${role(d.nodeLine)} (${d.nodeLine})`);
  }
  for (const l of labels) if (hex(directFill(spPr(l))) !== role(d.labelFill)) problems.push(`label "${shapeText(l)}" fill ${hex(directFill(spPr(l)))} want ${role(d.labelFill)} (${d.labelFill})`);
  for (const [i, l] of lines.entries()) {
    if (hex(directFill(lnOf(l))) !== role(d.edge)) problems.push(`edge ${i + 1} colour ${hex(directFill(lnOf(l)))} want ${role(d.edge)} (${d.edge})`);
    if (first(lnOf(l)!, NS.a, "tailEnd")?.getAttribute("type") !== "triangle") problems.push(`edge ${i + 1} has no triangle arrow head`);
  }
  for (const rPr of [...all(group, NS.a, "rPr")]) {
    const c = hex(first(rPr, NS.a, "schemeClr")?.getAttribute("val"));
    const face = first(rPr, NS.a, "latin")?.getAttribute("typeface");
    if (c !== role(d.text) || face !== FONT_REF[d.font]) problems.push(`run colour ${c} font ${face}, want ${role(d.text)} (${d.text}) ${FONT_REF[d.font]} (${d.font})`);
  }
  expect(problems.length === 0, `node fills (${d.nodeFill}), node outlines (${d.nodeLine}), edge lines (${d.edge}) with arrow heads, label fills (${d.labelFill}) and text (${d.text}, ${FONT_REF[d.font]}) resolve to the style's role values ${problems.slice(0, 5).join("; ")}`);

  // The group stays inside the diagram frame; the slide names no literal colour or font.
  const [gx, gy, gw, gh] = frameOf(kids(group, NS.p, "grpSpPr")[0]!).split(",").map(Number) as [number, number, number, number];
  const [fx, fy, fw, fh] = emuFrame(DATA_FRAMES.dataDiagram, emuPerPx).split(",").map(Number) as [number, number, number, number];
  expect(gx >= fx && gy >= fy && gx + gw <= fx + fw && gy + gh <= fy + fh, `group ${gx},${gy},${gw},${gh} lies inside the diagram frame ${fx},${fy},${fw},${fh} EMU`);
  const literal = ["srgbClr", "sysClr", "scrgbClr", "hslClr", "prstClr"].flatMap((t) => all(doc, NS.a, t)).length;
  const faces = ["latin", "ea", "cs", "sym"].flatMap((t) => all(doc, NS.a, t)).map((e) => e.getAttribute("typeface") ?? "").filter((f) => !f.startsWith("+"));
  expect(literal === 0 && faces.length === 0, `diagram slide holds no literal colour (${literal}) and no literal font name (${faces.join(", ")})`);
}

/** Cell values of one sheet of an .xlsx, by reference (A1 ...): shared strings resolved, numbers as text. */
function workbookCells(xlsx: Pkg, sheetName: string): Map<string, string> {
  const wb = xml(xlsx, "xl/workbook.xml");
  const sheet = all(wb, NS.ss, "sheet").find((s) => s.getAttribute("name") === sheetName);
  const rid = sheet?.getAttributeNS(NS.r, "id");
  const target = all(xml(xlsx, "xl/_rels/workbook.xml.rels"), NS.rel, "Relationship").find((r) => r.getAttribute("Id") === rid)?.getAttribute("Target");
  if (!target) throw new Error(`workbook has no sheet "${sheetName}"`);
  const strings = xlsx["xl/sharedStrings.xml"] ? all(xml(xlsx, "xl/sharedStrings.xml"), NS.ss, "si").map((si) => all(si, NS.ss, "t").map((t) => t.textContent ?? "").join("")) : [];
  const cells = new Map<string, string>();
  for (const c of all(xml(xlsx, resolve("xl", target)), NS.ss, "c")) {
    const v = first(c, NS.ss, "v")?.textContent ?? first(c, NS.ss, "t")?.textContent ?? "";
    cells.set(c.getAttribute("r")!, c.getAttribute("t") === "s" ? strings[Number(v)]! : v);
  }
  return cells;
}
/** Expands a one-row or one-column reference like Sheet1!$B$2:$B$5 into its sheet name and cell names. */
function expandRef(f: string): { sheet: string; cells: string[] } {
  const m = /^(.+)!\$?([A-Z]+)\$?(\d+)(?::\$?([A-Z]+)\$?(\d+))?$/.exec(f.trim());
  if (!m) throw new Error(`cannot read reference ${f}`);
  const col = (s: string) => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
  const name = (c: number) => { let s = ""; for (; c > 0; c = Math.floor((c - 1) / 26)) s = String.fromCharCode(65 + ((c - 1) % 26)) + s; return s; };
  const [c1, r1] = [col(m[2]!), Number(m[3])];
  const [c2, r2] = m[4] ? [col(m[4]), Number(m[5])] : [c1, r1];
  const cells: string[] = [];
  for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) cells.push(`${name(c)}${r}`);
  return { sheet: m[1]!.replace(/^'|'$/g, ""), cells };
}
const cacheValues = (el: Element | undefined) => (el ? all(el, NS.c, "pt").map((p) => first(p, NS.c, "v")?.textContent ?? "") : []);

/** The table slide and the chart slide: text and numbers equal the data file, colours resolve to the style's roles. */
function checkDataSlides(pkg: Pkg, parts: string[], style: any, data: any, emuPerPx: number) {
  const hex = schemeResolver(pkg);
  const role = (r: string) => style.colours[r].toUpperCase();
  const [tablePart, chartSlidePart, diagramPart] = parts;
  checkDiagramSlide(pkg, diagramPart!, style, emuPerPx);
  for (const [i, part] of parts.entries()) {
    const layoutPart = resolve(dirOf(part), relTargets(pkg, relsOf(part), "slideLayout")[0]!);
    const layoutName = one(xml(pkg, layoutPart), NS.p, "cSld").getAttribute("name");
    const title = placeholders(xml(pkg, part)).find((p) => p.type === "title")?.text;
    const wantTitle = [data.titles.table, data.titles.chart, data.titles.diagram][i];
    expect(layoutName === DATA_SLIDE_LAYOUTS[i] && title === wantTitle, `${part}: layout "${layoutName}" (want ${DATA_SLIDE_LAYOUTS[i]}), title from the data file`);
  }

  // Table: a:tbl of real cells; header row = category header and series names, one row per category.
  const tdoc = xml(pkg, tablePart!);
  const frames = all(tdoc, NS.p, "graphicFrame").filter((g) => first(g, NS.a, "tbl"));
  expect(frames.length === 1, `table slide holds ${frames.length} graphic frame with a:tbl, want 1`);
  if (frames.length !== 1) return;
  expect(frameOf(frames[0]!) === emuFrame(DATA_FRAMES.dataTable, emuPerPx), `table frame ${frameOf(frames[0]!)} = region ${emuFrame(DATA_FRAMES.dataTable, emuPerPx)}`);
  const rows = all(frames[0]!, NS.a, "tr").map((tr) => all(tr, NS.a, "tc"));
  const wantRows = [[data.categoryHeader, ...data.series.map((s: any) => s.name)], ...data.categories.map((c: string, i: number) => [c, ...data.series.map((s: any) => String(s.values[i]))])];
  const gotText = rows.map((r) => r.map((tc) => all(tc, NS.a, "t").map((t) => t.textContent ?? "").join("")));
  expect(JSON.stringify(gotText) === JSON.stringify(wantRows), `table cells (${rows.length} rows by ${rows[0]?.length} columns) hold the data file text ${JSON.stringify(gotText)}`);
  const t = style.table;
  const cellProblems: string[] = [];
  for (const [r, row] of rows.entries()) for (const [c, tc] of row.entries()) {
    const header = r === 0;
    const rpr = first(tc, NS.a, "rPr");
    const textHex = hex(rpr && first(rpr, NS.a, "schemeClr")?.getAttribute("val"));
    const face = rpr && first(rpr, NS.a, "latin")?.getAttribute("typeface");
    const tcPr = first(tc, NS.a, "tcPr");
    const ruleHex = hex(directFill(first(tcPr!, NS.a, "lnB")));
    const wantText = role(header ? t.headerText : t.text), wantFace = FONT_REF[header ? t.headerFont : t.font];
    if (textHex !== wantText) cellProblems.push(`r${r}c${c} text ${textHex} want ${wantText}`);
    if (face !== wantFace) cellProblems.push(`r${r}c${c} font ${face} want ${wantFace}`);
    if (ruleHex !== role(t.rule)) cellProblems.push(`r${r}c${c} rule ${ruleHex} want ${role(t.rule)}`);
    if (header && hex(directFill(tcPr)) !== role(t.headerFill)) cellProblems.push(`r${r}c${c} fill ${hex(directFill(tcPr))} want ${role(t.headerFill)}`);
  }
  const headerFill = hex(directFill(first(rows[0]![0]!, NS.a, "tcPr")));
  expect(cellProblems.length === 0, `table header fill ${headerFill} = ${t.headerFill}, header text ${t.headerText}, body text ${t.text}, rules ${t.rule}, fonts ${FONT_REF[t.headerFont]}/${FONT_REF[t.font]}, all through theme slots ${cellProblems.slice(0, 4).join("; ")}`);

  // Chart: a c:chart graphic frame whose chart part names an embedded workbook.
  const cdoc = xml(pkg, chartSlidePart!);
  const chartRef = first(cdoc, NS.c, "chart");
  const chartFrame = all(cdoc, NS.p, "graphicFrame").find((g) => first(g, NS.c, "chart"));
  expect(!!chartRef && !!chartFrame && frameOf(chartFrame) === emuFrame(DATA_FRAMES.dataChart, emuPerPx), `chart slide holds a c:chart graphic frame on the region ${chartFrame && frameOf(chartFrame)}`);
  if (!chartRef) return;
  const chartRid = chartRef.getAttributeNS(NS.r, "id");
  const chartTarget = all(xml(pkg, relsOf(chartSlidePart!)), NS.rel, "Relationship").find((r) => r.getAttribute("Id") === chartRid)?.getAttribute("Target");
  const chartPart = chartTarget && resolve(dirOf(chartSlidePart!), chartTarget);
  expect(!!chartPart && !!pkg[chartPart], `chart part ${chartPart} exists`);
  if (!chartPart || !pkg[chartPart]) return;
  const chart = xml(pkg, chartPart);
  const extRid = first(chart, NS.c, "externalData")?.getAttributeNS(NS.r, "id");
  const wbRel = all(xml(pkg, relsOf(chartPart)), NS.rel, "Relationship").find((r) => r.getAttribute("Id") === extRid);
  const wbPart = wbRel && resolve(dirOf(chartPart), wbRel.getAttribute("Target")!);
  const embedded = !!wbRel && wbRel.getAttribute("Type")!.endsWith("/package") && wbRel.getAttribute("TargetMode") !== "External" && !!wbPart && !!pkg[wbPart];
  expect(embedded && wbPart!.endsWith(".xlsx"), `chart c:externalData points at an embedded workbook ${wbPart}`);
  if (!embedded) return;
  const xlsx: Pkg = unzipSync(pkg[wbPart!]!);
  expect(!!first(chart, NS.c, "barChart") && first(chart, NS.c, "barDir")?.getAttribute("val") === "col", `chart is a native column bar chart (c:barChart, barDir col)`);
  const sers = all(chart, NS.c, "ser");
  expect(sers.length === data.series.length, `chart has ${sers.length} series, data file has ${data.series.length}`);
  const c = style.chart;
  for (const [i, ser] of sers.entries()) {
    const want = data.series[i];
    const tx = first(ser, NS.c, "tx"), cat = first(ser, NS.c, "cat"), val = first(ser, NS.c, "val");
    const cache = { name: cacheValues(tx), cats: cacheValues(cat), vals: cacheValues(val).map(Number) };
    expect(cache.name[0] === want?.name && JSON.stringify(cache.cats) === JSON.stringify(data.categories) && JSON.stringify(cache.vals) === JSON.stringify(want?.values),
      `series ${i + 1} chart cache: name "${cache.name[0]}", categories and values ${JSON.stringify(cache.vals)} = data file`);
    // The workbook cells the series formulas point at hold the same name, categories and values.
    const fromBook = (el: Element | undefined) => { const ref = expandRef(first(el!, NS.c, "f")!.textContent!); const cells = workbookCells(xlsx, ref.sheet); return ref.cells.map((r) => cells.get(r) ?? "(empty)"); };
    const book = { name: fromBook(tx), cats: fromBook(cat), vals: fromBook(val).map(Number) };
    expect(book.name[0] === want?.name && JSON.stringify(book.cats) === JSON.stringify(data.categories) && JSON.stringify(book.vals) === JSON.stringify(want?.values),
      `series ${i + 1} embedded workbook cells at ${first(val!, NS.c, "f")?.textContent}: ${JSON.stringify(book.vals)} = data file`);
    const spPr = Array.from(ser.childNodes).find((n): n is Element => (n as Element).localName === "spPr");
    const scheme = directFill(spPr);
    expect(hex(scheme) === role(c.series[i]), `series ${i + 1} colour ${scheme} -> ${hex(scheme)} = role ${c.series[i]} ${role(c.series[i])}`);
  }
  // Every chart text (axis labels, legend, data labels) uses the chart text role and the theme font reference.
  const textProblems: string[] = [];
  for (const rpr of all(chart, NS.a, "defRPr")) {
    const clr = hex(directFill(rpr)), face = first(rpr, NS.a, "latin")?.getAttribute("typeface");
    if (clr !== role(c.text) || face !== FONT_REF[c.font]) textProblems.push(`${clr} ${face}`);
  }
  expect(textProblems.length === 0, `chart text: colour role ${c.text}, font ${FONT_REF[c.font]} ${textProblems.slice(0, 3).join("; ")}`);
}

function checkHtml(name: string, htmlPath: string, style: any, content: any) {
  console.log(`\n# ${name}.html`);
  const html = readFileSync(htmlPath, "utf8");
  const doc = parse(html, "text/html");
  const sections = Array.from(doc.getElementsByTagName("section")).filter((s) => s.getAttribute("class") === "slide");
  expect(sections.length === SLIDE_COUNT, `${sections.length} slide sections, want ${SLIDE_COUNT}`);
  for (const role of ["heading", "body"]) expect(html.includes(`@font-face { font-family: "${style.fonts[role]}"`), `HTML loads the ${role} font "${style.fonts[role]}" as a font file`);
  for (const [role, t] of Object.entries<any>(style.text)) {
    const lh = t.size * LINE_HEIGHT_RATIO;
    expect(html.includes(`.role-${role} {`) && new RegExp(`\\.role-${role} \\{[^}]*line-height: ${lh}px`).test(html), `HTML role ${role}: line-height ${lh}px`);
  }
  for (const [i, sec] of sections.entries()) {
    const want = content.slides[i];
    expect(sec.getAttribute("data-layout") === want.layout, `html slide ${i + 1} layout "${sec.getAttribute("data-layout")}"`);
    const divs = Array.from(sec.getElementsByTagName("div"));
    const regions = LAYOUTS[want.layout as keyof typeof LAYOUTS];
    for (const r of regions) {
      const d = divs.find((e) => e.getAttribute("data-region") === r.name);
      const box = `left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px`;
      const textOk = r.kind === "picture" ? d?.getElementsByTagName("img").length === 1 : d?.textContent === want.text[r.name];
      expect(!!d && d.getAttribute("style") === box && textOk, `html slide ${i + 1}.${r.name}: region box ${box} holds the content`);
    }
  }
}

// Criterion 1: one command writes a .pptx and an .html per style.
const outDir = mkdtempSync(join(tmpdir(), "folio-spike-check-"));
const styleNames = readdirSync("styles").filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).sort();
const build = Bun.spawnSync(["bun", "src/build.ts", "--out", outDir], { stdout: "inherit", stderr: "inherit" });
expect(build.exitCode === 0, `build command "bun src/build.ts --out <dir>" exits 0`);
for (const n of styleNames) expect(existsSync(join(outDir, `${n}.pptx`)) && existsSync(join(outDir, `${n}.html`)), `${n}.pptx and ${n}.html written`);

const signatures: string[] = [], themes: string[] = [], styles: any[] = [];
for (const n of styleNames) {
  const stylePath = join("styles", `${n}.json`);
  const style = await Bun.file(stylePath).json();
  const content = await Bun.file(join("content", `${n}.json`)).json();
  const data = await Bun.file(join("data", `${n}.json`)).json();
  styles.push(style);
  console.log(`\n# ${stylePath}`);
  checkStyleFile(stylePath, style);
  signatures.push(checkDeck(n, join(outDir, `${n}.pptx`), style, content, data));
  themes.push(strFromU8(unzipSync(new Uint8Array(readFileSync(join(outDir, `${n}.pptx`))))["ppt/theme/theme1.xml"]!));
  checkHtml(n, join(outDir, `${n}.html`), style, content);

  // Criterion 4: Chrome renders each HTML slide to a 1920 by 1080 image.
  const pngDir = join(outDir, "png");
  const render = Bun.spawnSync(["bun", "src/render.ts", pngDir, join(outDir, `${n}.html`)], { stdout: "ignore", stderr: "inherit" });
  expect(render.exitCode === 0, `Chrome render of ${n}.html exits 0`);
  for (let i = 1; i <= SLIDE_COUNT; i++) {
    const png = join(pngDir, `${n}-${i}.png`);
    const size = existsSync(png) ? pngSize(png) : { w: 0, h: 0 };
    expect(size.w === STAGE.w && size.h === STAGE.h, `${png} is ${size.w}x${size.h}, want ${STAGE.w}x${STAGE.h}`);
  }
}

// Criterion 3: the files differ only by style data; no layout code names a colour, font or size.
console.log("\n# across styles and code");
expect(styleNames.length >= 3, `at least three styles (${styleNames.join(", ")})`);
const distinct = (f: (s: any) => unknown) => new Set(styles.map((s) => JSON.stringify(f(s)))).size === styles.length;
expect(distinct((s) => s.colours.paper) && distinct((s) => s.colours.accent), `styles differ in paper and accent colour`);
expect(distinct((s) => s.fonts.heading) && distinct((s) => s.fonts.body), `styles differ in heading and body font`);
expect(distinct((s) => s.radius), `styles differ in radius (${styles.map((s) => s.radius).join(", ")} px)`);
expect(new Set(themes).size === themes.length, `each style yields a different theme1.xml`);
// folio #4 criterion 2 holds in styles whose table header and chart series values differ.
const roleHex = (s: any, r: string) => s.colours[r];
expect(distinct((s) => roleHex(s, s.table.headerFill)) && distinct((s) => s.chart.series.map((r: string) => roleHex(s, r))),
  `styles differ in table header fill (${styles.map((s) => roleHex(s, s.table.headerFill)).join(", ")}) and chart series colours`);
expect(new Set(signatures).size === 1, `placeholder types, idx and frames are identical in every style's layouts`);
const fontNames = styles.flatMap((s) => [s.fonts.heading, s.fonts.body]);
for (const f of readdirSync("src").filter((f) => f.endsWith(".ts"))) {
  const src = readFileSync(join("src", f), "utf8");
  const hex = src.match(/["'`#]#?[0-9A-Fa-f]{6}["'`]/g) ?? [];
  const fonts = fontNames.filter((n) => src.includes(n));
  const sizes = src.match(/\b(size|fontSize|sizePt|font-size)\s*:\s*\d/g) ?? [];
  expect(hex.length === 0 && fonts.length === 0 && sizes.length === 0, `src/${f} names no colour, font or size literal ${[...hex, ...fonts, ...sizes].join(" ")}`);
}

// folio #4 criterion 3: a data file edit alone changes the table, the chart cache and the workbook.
// A temp copy of the inputs gets changed numbers; the same build command builds it.
console.log("\n# changed data file, no code change");
{
  const name = styleNames[0]!;
  const copy = mkdtempSync(join(tmpdir(), "folio-spike-data-"));
  for (const dir of ["styles", "content", "data", "fonts", "diagrams"]) cpSync(dir, join(copy, dir), { recursive: true });
  const original = await Bun.file(join("data", `${name}.json`)).json();
  const changed = structuredClone(original);
  // Two edits in different series and categories, so a swap or an offset cannot pass.
  changed.series[0].values[0] += 13;
  changed.series.at(-1).values[changed.categories.length - 1] += 7;
  writeFileSync(join(copy, "data", `${name}.json`), JSON.stringify(changed, null, 2));
  expect(JSON.stringify(changed) !== JSON.stringify(original), `data/${name}.json copy changed: series 1 value 1 ${original.series[0].values[0]} -> ${changed.series[0].values[0]}, last series last value ${original.series.at(-1).values.at(-1)} -> ${changed.series.at(-1).values.at(-1)}`);
  const out = join(copy, "out");
  const rebuild = Bun.spawnSync(["bun", join(process.cwd(), "src", "build.ts"), "--out", out, name], { cwd: copy, stdout: "ignore", stderr: "inherit" });
  expect(rebuild.exitCode === 0, `the same build command on the changed copy exits 0 (${copy})`);
  const style = await Bun.file(join("styles", `${name}.json`)).json();
  const content = await Bun.file(join("content", `${name}.json`)).json();
  if (rebuild.exitCode === 0) checkDeck(`${name} (changed data)`, join(out, `${name}.pptx`), style, content, changed);
}

console.log(`\n${failures === 0 ? "PASS" : `FAIL (${failures})`}  output in ${outDir}`);
process.exit(failures === 0 ? 0 : 1);
