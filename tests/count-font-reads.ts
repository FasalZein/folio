// Preloaded by tests/font-reads.test.ts into a `folio build` subprocess
// (`bun --preload`). It counts, by path, every read of a .ttf or .otf file
// through node:fs, and every opentype.js parse by the byte length of the
// parsed font, and writes both as JSON to the file that FOLIO_FONT_READS names
// when the process exits. The build's own code is not changed.
import { plugin } from "bun";

const FONT_FILE = /\.(ttf|otf)$/i;
const PARSE_START = "function parseBuffer(buffer, opt = {}) {";
const reads: Record<string, number> = {};
const parses: number[] = [];
(globalThis as { folioFontParses?: number[] }).folioFontParses = parses;

// A named import of node:fs sees a change made through require before it is imported.
const fs = require("node:fs");
const count = (path: unknown) => {
  const name = String(path);
  if (FONT_FILE.test(name)) reads[name] = (reads[name] ?? 0) + 1;
};
for (const name of ["readFileSync", "readFile", "openSync", "open", "createReadStream"]) {
  const real = fs[name];
  fs[name] = function (path: unknown, ...rest: unknown[]) {
    count(path);
    return real.call(this, path, ...rest);
  };
}
const realPromiseRead = fs.promises.readFile;
fs.promises.readFile = (path: unknown, ...rest: unknown[]) => {
  count(path);
  return realPromiseRead(path, ...rest);
};

plugin({
  name: "count opentype.js parses",
  setup(build) {
    // Bun resolves the import to the UMD build (dist/opentype.js), whose named exports it finds only
    // through its CommonJS check; returned contents lose that check. Serve the ES module build of the
    // same version instead, which declares its exports.
    build.onLoad({ filter: /opentype\.js[\\/]dist[\\/]opentype\.m?js$/ }, async ({ path: file }) => {
      const path = file.replace(/\.js$/, ".mjs");
      const source = await Bun.file(path).text();
      if (!source.includes(PARSE_START)) throw new Error(`count-font-reads: ${path} has no "${PARSE_START}"; update the preload for this opentype.js`);
      return { contents: source.replace(PARSE_START, () => PARSE_START + " globalThis.folioFontParses.push(buffer.byteLength);"), loader: "js" };
    });
  },
});

process.on("exit", () => {
  fs.writeFileSync(process.env.FOLIO_FONT_READS, JSON.stringify({ reads, parses }));
});
