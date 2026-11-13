// Check for folio #2 (and the folio #1 theme checks it folds in).
// Runs the one build command into a temp folder, renders the HTML with Chrome, unzips each
// .pptx and asserts on the package XML. Expected values come from the style files, the
// content files, the region definition (src/regions.ts) and the role tables below, never
// from the library output.
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { unzipSync, strFromU8 } from "fflate";
import { DOMParser, type Element, type Document } from "@xmldom/xmldom";
import { LAYOUTS, LAYOUT_NAMES, STAGE, type Region } from "../src/regions";

const NS = {
  a: "http://schemas.openxmlformats.org/drawingml/2006/main",
  p: "http://schemas.openxmlformats.org/presentationml/2006/main",
  rel: "http://schemas.openxmlformats.org/package/2006/relationships",
};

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
const SLIDE_COUNT = 4;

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
function checkDeck(name: string, pptxPath: string, style: any, content: any): string {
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
  for (const part of [...layoutParts, ...slideParts]) {
    const doc = xml(pkg, part);
    for (const tag of ["srgbClr", "sysClr", "scrgbClr", "hslClr", "prstClr"]) for (const el of all(doc, NS.a, tag)) literalColours.push(`${part}:${tag}=${el.getAttribute("val")}`);
    for (const tag of ["latin", "ea", "cs", "sym"]) for (const el of all(doc, NS.a, tag)) {
      const face = el.getAttribute("typeface") ?? "";
      if (!face.startsWith("+")) literalFonts.push(`${part}:${tag}=${face}`);
    }
  }
  expect(literalColours.length === 0, `layout and slide parts hold no literal colour ${literalColours.slice(0, 5).join(" ")}`);
  expect(literalFonts.length === 0, `layout and slide parts hold no literal font name, only theme refs ${literalFonts.slice(0, 5).join(" ")}`);

  // Layouts: each named layout of the region definition, with one placeholder per region.
  const layoutByName = new Map<string, string>();
  for (const part of layoutParts) layoutByName.set(one(xml(pkg, part), NS.p, "cSld").getAttribute("name")!, part);
  const masterLayoutIds = new Set(all(xml(pkg, masters[0]!), NS.p, "sldLayoutId").map((e) => e.getAttribute("r:id")));
  const masterLayouts = all(xml(pkg, relsOf(masters[0]!)), NS.rel, "Relationship")
    .filter((r) => masterLayoutIds.has(r.getAttribute("Id"))).map((r) => resolve("ppt/slideMasters", r.getAttribute("Target")!));
  const signature: string[] = [];
  for (const layout of LAYOUT_NAMES) {
    const part = layoutByName.get(layout);
    expect(!!part && masterLayouts.includes(part), `layout "${layout}" exists and the master lists it (${part})`);
    if (!part) continue;
    const doc = xml(pkg, part);
    const bgClr = first(first(doc, NS.p, "bg") ?? doc, NS.a, "schemeClr")?.getAttribute("val");
    expect(bgClr === ROLE_SCHEME.paper, `${layout}: background is theme colour ${bgClr}, want ${ROLE_SCHEME.paper} (paper)`);
    const phs = placeholders(doc);
    const regions = LAYOUTS[layout];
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
  expect(slideParts.length === SLIDE_COUNT && content.slides.length === SLIDE_COUNT, `${slideParts.length} slides, content has ${content.slides.length}, want ${SLIDE_COUNT}`);
  for (const [i, part] of slideParts.entries()) {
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
  return signature.join("\n");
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
  styles.push(style);
  console.log(`\n# ${stylePath}`);
  checkStyleFile(stylePath, style);
  signatures.push(checkDeck(n, join(outDir, `${n}.pptx`), style, content));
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
expect(new Set(signatures).size === 1, `placeholder types, idx and frames are identical in every style's layouts`);
const fontNames = styles.flatMap((s) => [s.fonts.heading, s.fonts.body]);
for (const f of readdirSync("src").filter((f) => f.endsWith(".ts"))) {
  const src = readFileSync(join("src", f), "utf8");
  const hex = src.match(/["'`#]#?[0-9A-Fa-f]{6}["'`]/g) ?? [];
  const fonts = fontNames.filter((n) => src.includes(n));
  const sizes = src.match(/\b(size|fontSize|sizePt|font-size)\s*:\s*\d/g) ?? [];
  expect(hex.length === 0 && fonts.length === 0 && sizes.length === 0, `src/${f} names no colour, font or size literal ${[...hex, ...fonts, ...sizes].join(" ")}`);
}

console.log(`\n${failures === 0 ? "PASS" : `FAIL (${failures})`}  output in ${outDir}`);
process.exit(failures === 0 ? 0 : 1);
