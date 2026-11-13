// D27: the fixed role list. This is the only place that names the roles.
// Style loading reads it for both checks (missing role, unknown key) and the
// page styling reads only the CSS variables made from it (D14).

/** How a role value is written in a style file. */
export type RoleKind = "colour" | "type" | "length" | "count";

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
  // Slide type roles: the text sizes of a deck's slide regions on the 1920 by
  // 1080 stage (src/slide-layouts.ts). One for each type role a region names.
  "slide-display": "type",
  "slide-title": "type",
  "slide-body": "type",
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
  "page-margin-top": "length",
  "page-margin-right": "length",
  "page-margin-bottom": "length",
  "page-margin-left": "length",
} as const satisfies Record<string, RoleKind>;

export type RoleName = keyof typeof ROLES;

export const ROLE_NAMES = Object.keys(ROLES) as RoleName[];

/** The fields of every type role value. */
export const TYPE_FIELDS = ["family", "size", "weight", "line-height", "tracking"] as const;

export type TypeField = (typeof TYPE_FIELDS)[number];
