// Check for folio #1 acceptance criteria 2, 3 and 4.
// Builds one .pptx per style file through the real build command, unzips it,
// and asserts on the package XML. Expected values come from the style data
// files and the role -> slot table below, never from the library output.
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, basename } from "node:path";
import { unzipSync, strFromU8 } from "fflate";
import { DOMParser, type Element, type Document } from "@xmldom/xmldom";

const NS = {
  a: "http://schemas.openxmlformats.org/drawingml/2006/main",
  p: "http://schemas.openxmlformats.org/presentationml/2006/main",
  rel: "http://schemas.openxmlformats.org/package/2006/relationships",
};

// The contract: which colour role fills which theme slot.
const SLOT_ROLE = {
  dk1: "ink", lt1: "paper", dk2: "panelText", lt2: "panel",
  accent1: "accent", accent2: "muted", accent3: "line",
  accent4: "positive", accent5: "negative", accent6: "warning",
  hlink: "accent", folHlink: "muted",
} as const;

// Office 2013+ default theme palette (dk1/lt1 are sysClr windowText/window).
const OFFICE_DEFAULT: Record<string, string> = {
  dk1: "000000", lt1: "FFFFFF", dk2: "44546A", lt2: "E7E6E6",
  accent1: "4472C4", accent2: "ED7D31", accent3: "A5A5A5", accent4: "FFC000",
  accent5: "5B9BD5", accent6: "70AD47", hlink: "0563C1", folHlink: "954F72",
};

let failures = 0;
function expect(ok: boolean, msg: string) {
  console.log(`${ok ? "ok  " : "FAIL"} ${msg}`);
  if (!ok) failures++;
}

type Pkg = Record<string, Uint8Array>;
const xml = (pkg: Pkg, part: string): Document => {
  const bytes = pkg[part];
  if (!bytes) throw new Error(`missing part ${part}`);
  return new DOMParser().parseFromString(strFromU8(bytes), "text/xml");
};
const all = (node: Document | Element, ns: string, tag: string): Element[] =>
  Array.from(node.getElementsByTagNameNS(ns, tag));
const one = (node: Document | Element, ns: string, tag: string): Element => {
  const found = all(node, ns, tag);
  if (found.length !== 1) throw new Error(`expected one ${tag}, found ${found.length}`);
  return found[0]!;
};
const relTargets = (pkg: Pkg, relsPart: string, typeSuffix: string): string[] =>
  all(xml(pkg, relsPart), NS.rel, "Relationship")
    .filter((r) => r.getAttribute("Type")!.endsWith(`/${typeSuffix}`))
    .map((r) => r.getAttribute("Target")!);
// Resolve "../slideLayouts/slideLayout2.xml" relative to "ppt/slides/".
const resolve = (fromDir: string, target: string) => {
  const parts = fromDir.split("/");
  for (const seg of target.split("/")) seg === ".." ? parts.pop() : parts.push(seg);
  return parts.join("/");
};
const relsOf = (part: string) => part.replace(/([^/]+)$/, "_rels/$1.rels");
const dirOf = (part: string) => part.slice(0, part.lastIndexOf("/"));

interface Ph { type: string; idx: string; text: string }
function placeholders(doc: Document): Ph[] {
  return all(doc, NS.p, "sp").flatMap((sp) => {
    const ph = all(sp, NS.p, "ph")[0];
    if (!ph) return [];
    return [{
      type: ph.getAttribute("type") || "obj",
      idx: ph.getAttribute("idx") || "0",
      text: all(sp, NS.a, "t").map((t) => t.textContent ?? "").join(""),
    }];
  });
}

function checkDeck(stylePath: string, pptxPath: string, style: any): string {
  console.log(`\n# ${basename(stylePath)} -> ${pptxPath}`);
  const pkg: Pkg = unzipSync(new Uint8Array(readFileSync(pptxPath)));

  // Criterion 2: theme colour slots and fonts hold the style's values.
  const themes = Object.keys(pkg).filter((p) => /^ppt\/theme\/theme\d+\.xml$/.test(p));
  const masterRels = relTargets(pkg, "ppt/slideMasters/_rels/slideMaster1.xml.rels", "theme");
  expect(masterRels.length === 1, `slide master links one theme (${masterRels.join(",")}); package has ${themes.length} theme parts`);
  const themePart = resolve("ppt/slideMasters", masterRels[0]!);
  const theme = xml(pkg, themePart);
  const scheme = one(theme, NS.a, "clrScheme");
  for (const [slot, role] of Object.entries(SLOT_ROLE)) {
    const want = style.colours[role].toUpperCase();
    const slotEl = all(scheme, NS.a, slot)[0];
    const srgb = slotEl && all(slotEl, NS.a, "srgbClr")[0];
    const got = srgb?.getAttribute("val")?.toUpperCase() ?? "(no srgbClr)";
    expect(got === want, `${themePart} ${slot} = ${got}, style ${role} = ${want}`);
    expect(got !== OFFICE_DEFAULT[slot], `${slot} is not the Office default ${OFFICE_DEFAULT[slot]}`);
  }
  const major = all(one(theme, NS.a, "majorFont"), NS.a, "latin")[0]?.getAttribute("typeface");
  const minor = all(one(theme, NS.a, "minorFont"), NS.a, "latin")[0]?.getAttribute("typeface");
  expect(major === style.fonts.heading, `major (heading) font = ${major}, style heading = ${style.fonts.heading}`);
  expect(minor === style.fonts.body, `minor (body) font = ${minor}, style body = ${style.fonts.body}`);

  // Criterion 3: one slide master, one slide, slide text inside placeholders the master's layout defines.
  const masters = Object.keys(pkg).filter((p) => /^ppt\/slideMasters\/slideMaster\d+\.xml$/.test(p));
  const slides = Object.keys(pkg).filter((p) => /^ppt\/slides\/slide\d+\.xml$/.test(p));
  const masterIds = all(xml(pkg, "ppt/presentation.xml"), NS.p, "sldMasterId");
  expect(masters.length === 1 && masterIds.length === 1, `one slide master (parts: ${masters.length}, sldMasterId: ${masterIds.length})`);
  expect(slides.length === 1, `one slide (parts: ${slides.length})`);
  const slidePart = slides[0]!;
  const layoutTargets = relTargets(pkg, relsOf(slidePart), "slideLayout");
  expect(layoutTargets.length === 1, `slide links one layout`);
  const layoutPart = resolve(dirOf(slidePart), layoutTargets[0]!);
  const layoutMaster = resolve(dirOf(layoutPart), relTargets(pkg, relsOf(layoutPart), "slideMaster")[0]!);
  expect(layoutMaster === masters[0], `${layoutPart} belongs to ${layoutMaster}`);
  const layoutIds = all(xml(pkg, masters[0]!), NS.p, "sldLayoutId").map((e) => e.getAttribute("r:id"));
  const masterLayoutTargets = all(xml(pkg, relsOf(masters[0]!)), NS.rel, "Relationship")
    .filter((r) => layoutIds.includes(r.getAttribute("Id")))
    .map((r) => resolve("ppt/slideMasters", r.getAttribute("Target")!));
  expect(masterLayoutTargets.includes(layoutPart), `master lists ${layoutPart} in its sldLayoutIdLst`);

  const layoutPh = placeholders(xml(pkg, layoutPart));
  const slidePh = placeholders(xml(pkg, slidePart));
  for (const kind of ["title", "body"]) {
    const s = slidePh.find((p) => p.type === kind);
    expect(!!s && s.text.length > 0, `slide has text in a ${kind} placeholder: ${JSON.stringify(s?.text)}`);
    const match = s && layoutPh.find((l) => l.type === s.type && l.idx === s.idx);
    expect(!!match, `slide ${kind} placeholder (type=${s?.type}, idx=${s?.idx}) is defined by ${layoutPart}`);
  }
  const title = slidePh.find((p) => p.type === "title");
  expect(!!title && title.text.includes(style.name), `title text names the style "${style.name}"`);
  return strFromU8(pkg[themePart]!);
}

const outDir = mkdtempSync(join(tmpdir(), "folio-pptx-check-"));
const styleFiles = readdirSync("styles").filter((f) => f.endsWith(".json")).sort();
const themeXml: string[] = [];
for (const f of styleFiles) {
  const stylePath = join("styles", f);
  const out = join(outDir, f.replace(/\.json$/, ".pptx"));
  const run = Bun.spawnSync(["bun", "src/build.ts", stylePath, out], { stdout: "inherit", stderr: "inherit" });
  expect(run.exitCode === 0, `build command exits 0 for ${stylePath}`);
  const style = await Bun.file(stylePath).json();
  themeXml.push(checkDeck(stylePath, out, style));
}

// Criterion 4: two style files, same code, different themes.
console.log("\n# across styles");
expect(styleFiles.length >= 2, `at least two style files (${styleFiles.join(", ")})`);
expect(new Set(themeXml).size === themeXml.length, `each style yields a different theme1.xml`);

console.log(`\n${failures === 0 ? "PASS" : `FAIL (${failures})`}  decks in ${outDir}`);
process.exit(failures === 0 ? 0 : 1);
