#!/usr/bin/env bun
import { parseArgs } from "node:util";
import { build } from "./build";
import { describeAll, describeComponent } from "./describe";
import { doctor } from "./doctor";
import { FolioError } from "./errors";
import { buildSample } from "./sample";

const USAGE = "usage: folio build <source.md> [--style <name or path>]\n       folio describe [<component>]\n       folio sample <style name or path>\n       folio doctor";

/** Every form in USAGE has a command word and at most one more word. */
const MAX_WORDS = 2;

type Command =
  | { name: "describe"; component: string | undefined }
  | { name: "build"; source: string; style: string | undefined }
  | { name: "sample"; style: string }
  | { name: "doctor" };

/**
 * The words and the --style value, or undefined when the arguments break the
 * USAGE syntax: an unknown option, an option with no value, or more than two words.
 */
function readArguments(argv: string[]): { words: string[]; style: string | undefined } | undefined {
  let parsed;
  try {
    // The style comes from front matter (D18); --style overrides it.
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { style: { type: "string" } } });
  } catch {
    return undefined;
  }
  if (parsed.positionals.length > MAX_WORDS) return undefined;
  return { words: parsed.positionals, style: parsed.values.style };
}

/** The command that the arguments ask for, or undefined when they do not match USAGE. */
function parseCommand(argv: string[]): Command | undefined {
  const read = readArguments(argv);
  if (read === undefined) return undefined;
  const { words: [command, argument], style } = read;
  return command !== undefined && Object.hasOwn(COMMANDS, command) ? COMMANDS[command]!(argument, style) : undefined;
}

/** Each command's reading of its one word and --style, or undefined when they do not match USAGE. */
const COMMANDS: Record<string, (argument: string | undefined, style: string | undefined) => Command | undefined> = {
  describe: (argument, style) => (style === undefined ? { name: "describe", component: argument } : undefined),
  build: (argument, style) => (argument === undefined ? undefined : { name: "build", source: argument, style }),
  // D33: the style is the one word after sample; --style is not taken.
  sample: (argument, style) => (argument === undefined || style !== undefined ? undefined : { name: "sample", style: argument }),
  doctor: (argument, style) => (argument === undefined && style === undefined ? { name: "doctor" } : undefined),
};

/** Runs a command and returns what it prints on success. */
async function run(command: Exclude<Command, { name: "doctor" }>): Promise<string> {
  if (command.name === "build") return build(command.source, command.style);
  if (command.name === "sample") return buildSample(command.style);
  return command.component === undefined ? describeAll() : describeComponent(command.component);
}

async function main(argv: string[]): Promise<number> {
  const command = parseCommand(argv);
  if (command === undefined) {
    console.error(USAGE);
    return 2;
  }
  if (command.name === "doctor") return runDoctor();
  try {
    console.log(await run(command));
    return 0;
  } catch (error) {
    if (!(error instanceof FolioError)) throw error;
    // One line per problem; a component check can report several.
    for (const line of error.message.split("\n")) console.error(`folio: ${line}`);
    return 1;
  }
}

/** D97: one line per check, in order; a failed check prints a `folio:` line on stderr and the command exits 1. */
async function runDoctor(): Promise<number> {
  const results = await doctor();
  for (const { passed, line } of results) {
    if (passed) console.log(line);
    else console.error(`folio: ${line}`);
  }
  return results.every((result) => result.passed) ? 0 : 1;
}

process.exitCode = await main(process.argv.slice(2));
