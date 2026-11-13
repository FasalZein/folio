// T4: package validity. Runs the Open XML SDK validator (tools/pptx-validator, a small .NET program
// on DocumentFormat.OpenXml) on built PowerPoint files. .NET is not installed on the host: nix
// supplies the SDK for the run from a pinned nixpkgs revision (nixos-unstable, 2026-11-04), and the
// first run downloads it. The command, from the repository root:
//   nix shell github:NixOS/nixpkgs/f302ca427f06601dacfaef254928ca1365b259b3#dotnet-sdk_10 -c dotnet run --disable-build-servers --project tools/pptx-validator -- <file.pptx> ...
// --disable-build-servers: without it the .NET compiler server stays running after the run.
import { join } from "node:path";

const project = join(import.meta.dir, "..", "tools", "pptx-validator");
const dotnetSdk = "github:NixOS/nixpkgs/f302ca427f06601dacfaef254928ca1365b259b3#dotnet-sdk_10";
// The validator's exit code for "a file has errors" (tools/pptx-validator/Program.cs).
const ERRORS_FOUND = 3;

/** The validator command for the given files; the first element is the program. */
export function validatorCommand(paths: string[]): string[] {
  return ["nix", "shell", dotnetSdk, "-c", "dotnet", "run", "--disable-build-servers", "--project", project, "--", ...paths];
}

/**
 * Validates PowerPoint files against the Open XML schema. `ok` is true only when every file has zero
 * errors. `output` holds one line per error, which names the file and the part (such as
 * `/ppt/slides/slide2.xml`), and one count line per file.
 */
export function validatePptx(paths: string[]): { ok: boolean; output: string } {
  const run = Bun.spawnSync(validatorCommand(paths), {
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, DOTNET_CLI_TELEMETRY_OPTOUT: "1", DOTNET_NOLOGO: "1" },
  });
  const output = run.stdout.toString();
  // Any exit code other than 0 and ERRORS_FOUND (nix, the .NET build, a usage error) is a broken run.
  if (run.exitCode !== 0 && run.exitCode !== ERRORS_FOUND) {
    throw new Error(`the PowerPoint validator did not run (exit ${run.exitCode}):\n${output}${run.stderr.toString()}`);
  }
  return { ok: run.exitCode === 0, output };
}
