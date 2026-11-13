#!/usr/bin/env bun
import { parseArgs } from "node:util";
import { build } from "./build";
import { describeAll, describeComponent } from "./describe";
import { FolioError } from "./errors";
import { DEFAULT_STYLE } from "./style";

const USAGE = "usage: folio build <source.md> [--style <name or path>]\n       folio describe [<component>]";

async function main(argv: string[]): Promise<number> {
  let parsed;
  try {
    // Until front matter exists (ticket #14), the style comes from --style.
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { style: { type: "string" } } });
  } catch {
    console.error(USAGE);
    return 2;
  }
  const [command, argument, ...rest] = parsed.positionals;
  const describes = command === "describe" && parsed.values.style === undefined;
  const builds = command === "build" && argument !== undefined;
  if (!(describes || builds) || rest.length > 0) {
    console.error(USAGE);
    return 2;
  }
  try {
    if (describes) {
      console.log(argument === undefined ? describeAll() : describeComponent(argument));
    } else if (argument !== undefined) {
      console.log(await build(argument, parsed.values.style ?? DEFAULT_STYLE));
    }
    return 0;
  } catch (error) {
    if (error instanceof FolioError) {
      // One line per problem; a component check can report several.
      for (const line of error.message.split("\n")) console.error(`folio: ${line}`);
      return 1;
    }
    throw error;
  }
}

process.exitCode = await main(process.argv.slice(2));
