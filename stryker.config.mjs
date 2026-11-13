// StrykerJS configuration. Run it through scripts/mutate.ts (bun run mutate),
// which names the file to mutate and the test files to run.
/** @type {import("@stryker-mutator/api/core").PartialStrykerOptions} */
export default {
  // No Bun test runner exists: the command runner runs `bun test` for every
  // mutant, and a failing command kills it. scripts/mutate.ts sets the test files.
  testRunner: "command",
  commandRunner: { command: "bun test" },
  coverageAnalysis: "off",
  // Each command starts Chrome: claim one heavy slot per two (heavy --slots 2).
  concurrency: 4,
  incremental: true,
  incrementalFile: "reports/stryker-incremental.json",
  // Stryker rewrites tsconfig.json paths in its sandbox copy through the
  // TypeScript JS API, which the native TypeScript 7 package does not have
  // ("ts.parseConfigFileTextToJson is not a function"). folio's tsconfig.json
  // has no extends or references to rewrite, so point the step at no file.
  // Revisit when tsconfig.json gains extends or references.
  tsconfigFile: "no-tsconfig-rewrite.json",
  ignorePatterns: ["spike", "tools/pptx-validator/bin", "tools/pptx-validator/obj"],
  reporters: ["clear-text", "progress", "json"],
  jsonReporter: { fileName: "reports/mutation/mutation.json" },
  tempDirName: ".stryker-tmp",
  cleanTempDir: "always",
};
