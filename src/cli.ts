#!/usr/bin/env bun
import { build, SourceNotFoundError } from "./build";

const USAGE = "usage: folio build <source.md>";

async function main(argv: string[]): Promise<number> {
  const [command, source, ...rest] = argv;
  if (command !== "build" || source === undefined || rest.length > 0) {
    console.error(USAGE);
    return 2;
  }
  try {
    const pdfPath = await build(source);
    console.log(pdfPath);
    return 0;
  } catch (error) {
    if (error instanceof SourceNotFoundError) {
      console.error(`folio: ${error.message}`);
      return 1;
    }
    throw error;
  }
}

process.exitCode = await main(process.argv.slice(2));
