/**
 * A fault in a source, a style or another input that fails the build. The
 * command prints its message, one `folio:` line per message line, and exits 1.
 * Every error class that fails a build extends this one.
 */
export class FolioError extends Error {}
