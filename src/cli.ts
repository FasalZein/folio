#!/usr/bin/env bun
import { parseArgs } from "node:util";
import { build } from "./build";
import { describeAll, describeComponent } from "./describe";
import { doctor } from "./doctor";
import { FolioError } from "./errors";
import { addKit, listKits } from "./kit";
import { buildSample } from "./sample";

const USAGE =
  "usage: folio build <source.md> [--style <name or path>]\n       folio describe [<component>]\n       folio sample [<style name or path>] [--kit <kit name or path>]\n       folio doctor\n       folio kit add <name> <kit folder>\n       folio kit list";

type Command =
  | { name: "describe"; component: string | undefined }
  | { name: "build"; source: string; style: string | undefined }
  | { name: "sample"; style: string | undefined; kit: string | undefined }
  | { name: "doctor" }
  | { name: "kit add"; kit: string; path: string }
  | { name: "kit list" };

/**
 * The words and the --style value, or undefined when the arguments break the
 * USAGE syntax: an unknown option or an option with no value.
 */
function readArguments(argv: string[]): { words: string[]; style: string | undefined; kit: string | undefined } | undefined {
  let parsed;
  try {
    // The style comes from front matter (D18); --style overrides it.
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { style: { type: "string" }, kit: { type: "string" } } });
  } catch {
    return undefined;
  }
  return { words: parsed.positionals, style: parsed.values.style, kit: parsed.values.kit };
}

/** The command that the arguments ask for, or undefined when they do not match USAGE. */
function parseCommand(argv: string[]): Command | undefined {
  const read = readArguments(argv);
  if (read === undefined) return undefined;
  const { words: [command, ...rest], style, kit } = read;
  // D120: only folio sample takes --kit.
  if (command === "sample") return sampleCommand(rest, style, kit);
  return command !== undefined && kit === undefined && Object.hasOwn(COMMANDS, command) ? COMMANDS[command]!(rest, style) : undefined;
}

/** D33, D120: a style as the one word after sample, a --kit, or both; --style is not taken. */
function sampleCommand([name, ...more]: string[], style: string | undefined, kit: string | undefined): Command | undefined {
  return (name === undefined && kit === undefined) || more.length > 0 || style !== undefined ? undefined : { name: "sample", style: name, kit };
}

/** Each command's reading of the words after it and --style, or undefined when they do not match USAGE. */
const COMMANDS: Record<string, (words: string[], style: string | undefined) => Command | undefined> = {
  describe: ([component, ...more], style) => (style === undefined && more.length === 0 ? { name: "describe", component } : undefined),
  build: ([source, ...more], style) => (source === undefined || more.length > 0 ? undefined : { name: "build", source, style }),
  doctor: (words, style) => (words.length === 0 && style === undefined ? { name: "doctor" } : undefined),
  // D117: the kit register.
  kit: ([action, ...more], style) => (style !== undefined ? undefined : kitCommand(action, more)),
};

function kitCommand(action: string | undefined, words: string[]): Command | undefined {
  const [kit, path, ...extra] = words;
  if (action === "list") return words.length === 0 ? { name: "kit list" } : undefined;
  return action === "add" && kit !== undefined && path !== undefined && extra.length === 0 ? { name: "kit add", kit, path } : undefined;
}

/** Runs a command and returns what it prints on success. */
async function run(command: Exclude<Command, { name: "doctor" }>): Promise<string> {
  if (command.name === "build") return build(command.source, command.style);
  if (command.name === "sample") return buildSample(command.style, command.kit);
  if (command.name === "kit add") return addKit(command.kit, command.path);
  if (command.name === "kit list") return listKits();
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
