// A style, held as data (GLOSSARY: Style). Spike subset of the D27 roles:
// colour roles plus the heading and body type roles.
export type Hex = string;

export interface Style {
  name: string;
  colours: {
    paper: Hex;
    ink: Hex;
    muted: Hex;
    line: Hex;
    panel: Hex;
    panelText: Hex;
    accent: Hex;
    positive: Hex;
    negative: Hex;
    warning: Hex;
  };
  fonts: { heading: string; body: string };
}

const COLOUR_ROLES = ["paper", "ink", "muted", "line", "panel", "panelText", "accent", "positive", "negative", "warning"] as const;
const HEX = /^[0-9A-F]{6}$/;

export async function loadStyle(path: string): Promise<Style> {
  const raw = (await Bun.file(path).json()) as Style;
  for (const role of COLOUR_ROLES) {
    const v = raw.colours?.[role];
    if (typeof v !== "string" || !HEX.test(v)) throw new Error(`${path}: colour role "${role}" must be 6 upper-case hex digits, got ${JSON.stringify(v)}`);
  }
  if (!raw.fonts?.heading || !raw.fonts?.body) throw new Error(`${path}: fonts.heading and fonts.body are required`);
  return raw;
}
