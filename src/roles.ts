// D27: the fixed role list. This is the only place that names the roles.
// Style loading reads it for both checks (missing role, unknown key) and the
// page styling reads only the CSS variables made from it (D14).

/** How a role value is written in a style file. */
export type RoleKind = "colour" | "type" | "length" | "absolute-length" | "count" | "factor";

export const ROLES = {
  // Colour roles.
  paper: "colour",
  ink: "colour",
  muted: "colour",
  line: "colour",
  card: "colour",
  tile: "colour",
  panel: "colour",
  "panel-ink": "colour",
  "panel-muted": "colour",
  accent: "colour",
  // D125: the fill of the endnote marker chip (10% accent over paper, in OKLAB).
  "accent-tint": "colour",
  "status-positive": "colour",
  "status-caution": "colour",
  "status-negative": "colour",
  "status-neutral": "colour",
  "evidence-verified": "colour",
  "evidence-stated": "colour",
  "evidence-inferred": "colour",
  "evidence-unknown": "colour",
  "evidence-contradicted": "colour",
  // Type roles. Each value holds the fields in TYPE_FIELDS.
  display: "type",
  title: "type",
  heading: "type",
  body: "type",
  label: "type",
  number: "type",
  // D73: on a slide, every type role is its value times this factor.
  "slide-type-scale": "factor",
  // Spacing steps, smallest first.
  "space-1": "length",
  "space-2": "length",
  "space-3": "length",
  "space-4": "length",
  "space-5": "length",
  "space-6": "length",
  "space-7": "length",
  "space-8": "length",
  // Radius.
  "radius-card": "length",
  "radius-chip": "length",
  // Line weight.
  "line-weight": "length",
  // Page grid.
  "grid-columns": "count",
  "grid-gutter": "length",
  // Page geometry: the page margins. The page size belongs to the document type (D5, D6).
  // Absolute units only (#51): Chrome reads em in the @page rule against the
  // root font size, while the header band probe in the page body reads it
  // against the body size. rem agrees in both, but the ticket keeps margins
  // absolute so one rule holds.
  "page-margin-top": "absolute-length",
  "page-margin-right": "absolute-length",
  "page-margin-bottom": "absolute-length",
  "page-margin-left": "absolute-length",
} as const satisfies Record<string, RoleKind>;

export type RoleName = keyof typeof ROLES;

export const ROLE_NAMES = Object.keys(ROLES) as RoleName[];

/** The roles whose value is a type. On a slide each is scaled by the slide type scale (D73). */
export type TypeRoleName = { [Name in RoleName]: (typeof ROLES)[Name] extends "type" ? Name : never }[RoleName];

/** The spacing steps, space-1 to space-8. */
export type SpaceRoleName = Extract<RoleName, `space-${number}`>;

export const SPACE_ROLE_NAMES = ROLE_NAMES.filter((name): name is SpaceRoleName => name.startsWith("space-"));

/** The fields of every type role value. */
export const TYPE_FIELDS = ["family", "size", "weight", "line-height", "tracking"] as const;

export type TypeField = (typeof TYPE_FIELDS)[number];
