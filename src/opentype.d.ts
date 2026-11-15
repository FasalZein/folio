// The part of opentype.js 2.0.0 that src/text-fit.ts reads. The package ships
// no type declarations.
declare module "opentype.js" {
  export type Glyph = { index: number; advanceWidth?: number };
  export type Font = {
    unitsPerEm: number;
    charToGlyph(ch: string): Glyph;
    getKerningValue(left: Glyph, right: Glyph): number;
    glyphs: { get(index: number): Glyph };
    substitution: { getLigatures(feature: string, script: string, language: string): { sub: number[]; by: number }[] };
  };
  export function parse(buffer: ArrayBuffer): Font;
}
