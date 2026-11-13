#!/usr/bin/env bun
import { parseArgs } from "node:util";
import { build, SourceNotFoundError } from "./build";
import { ComponentCheckError } from "./components/check";
import { DEFAULT_STYLE, StyleError } from "./style";

const USAGE = "usage: folio build <source.md> [--style <name or path>]";

async function main(argv: string[]): Promise<number> {
  let parsed;
  try {
    // Until front matter exists (ticket #14), the style comes from --style.
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { style: { type: "string" } } });
  } catch {
    console.error(USAGE);
    return 2;
  }
  const [command, source, ...rest] = parsed.positionals;
  if (command !== "build" || source === undefined || rest.length > 0) {
    console.error(USAGE);
    return 2;
  }
  try {
    const pdfPath = await build(source, parsed.values.style ?? DEFAULT_STYLE);
    console.log(pdfPath);
    return 0;
  } catch (error) {
    if (error instanceof SourceNotFoundError || error instanceof StyleError || error instanceof ComponentCheckError) {
      // One line per problem; a component check can report several.
      for (const line of error.message.split("\n")) console.error(`folio: ${line}`);
      return 1;
    }
    throw error;
  }
}

process.exitCode = await main(process.argv.slice(2));
