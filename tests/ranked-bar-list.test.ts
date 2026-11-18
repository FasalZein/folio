// T1: the command is the test seam. These tests run `folio build` as a
// subprocess on ranked bar list fixtures (#36, D16, D17, D20, D45, D68, D69,
// D74) and inspect only the PDF text, stderr, the exit code, the output folder
// and the page images.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractText, getDocumentProxy } from "unpdf";
import { expectReferenceImages } from "./reference-image";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures = join(import.meta.dir, "fixtures", "ranked-bar-list");

const BUILD_TIMEOUT_MS = 300_000; // a hang guard, not a speed check: builds slow down under host load

let workDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "folio-ranked-bar-list-"));
  copyFileSync(join(fixtures, "visits.yaml"), join(workDir, "visits.yaml"));
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

function fixtureSource(name: string): string {
  const source = join(workDir, `${name}.md`);
  copyFileSync(join(fixtures, `${name}.md`), source);
  return source;
}

function folio(...args: string[]) {
  const run = Bun.spawnSync(["bun", cli, ...args], { stdout: "pipe", stderr: "pipe" });
  return { exitCode: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
}

/** The 1-based line of the fixture that holds the marker text. */
function lineOf(name: string, marker: string): number {
  const index = readFileSync(join(fixtures, `${name}.md`), "utf8").split("\n").findIndex((line) => line.includes(marker));
  if (index < 0) throw new Error(`marker not in fixture ${name}: ${marker}`);
  return index + 1;
}

async function pdfText(path: string): Promise<string> {
  const pdf = await getDocumentProxy(new Uint8Array(readFileSync(path)));
  return (await extractText(pdf, { mergePages: true })).text.replace(/\s+/g, " ");
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

describe("ranked bar list", () => {
  test(
    "a ranked bar list builds in Gulf: the rows print in falling order of value whatever the source order, with every label, every value, the total and the takeaway in the PDF text",
    async () => {
      const run = folio("build", fixtureSource("visits"));
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const text = await pdfText(join(workDir, "visits", "visits.pdf"));
      // The takeaway's marked words print in place (D77); the total and Minor injury's value come from the data file by key (D20).
      expect(text).toContain("Chronic care brought the most visits, 14,900 of 48,200");
      expect(text).toContain("48,200 visits in total");
      // The source order is Vaccination, Chronic care, Other, Minor injury, Mental health, Child health. D82: values with group separators rank by their number and print as written.
      expect(text).toContain("Chronic care 14,900 Minor injury 9,800 Child health 8,300 Vaccination 6,700 Mental health 4,900 Other 3,600");
      expect(text).not.toContain(":mark");
    },
    BUILD_TIMEOUT_MS,
  );

  const fieldErrors = [
    // D69: a chart with no takeaway fails the schema check; a missing top-level field points at the fence.
    { name: "no-takeaway", marker: "```ranked-bar-list", field: "takeaway", reason: "missing (text)" },
    // D20: a missing data key fails as it does in a text field.
    { name: "missing-key", marker: "value: !data visits.dental", field: "rows[1].value", reason: 'data key "visits.dental": not found in data file visits.yaml' },
    // D77: a mark is the takeaway's grey part only.
    { name: "mark-elsewhere", marker: "total-caption:", field: "total-caption", reason: "a :mark is allowed only in the takeaway, where it draws the second part of the title; write these words without it" },
    { name: "negative", marker: "value: -40", field: "rows[1].value", reason: "-40 is below 0; a ranked bar list draws only values of 0 and more" },
    // D82: commas must group the digits in threes.
    { name: "bad-commas", marker: "value: 9,80", field: "rows[1].value", reason: '"9,80" is not a number: commas must group the digits in threes, such as 14,900 or 1,250,000' },
    // D20: a data key in a number field must hold a number.
    { name: "key-not-number", marker: "value: !data visits.reason", field: "rows[1].value", reason: 'data key "visits.reason" holds "Chronic", which is not a number (a number, such as 14,900 or 9.5, or !data visits.minor-injury)' },
    // A value past the largest number folio can read fails at its field.
    { name: "too-large", marker: "value: 1e400", field: "rows[1].value", reason: "is too large to draw; give a value under 1e308" },
    // D98: an unquoted 20-digit number is past the precision of a double and would print other digits.
    { name: "unquoted-digits", marker: "value: 12345678901234567890", field: "rows[1].value", reason: 'the unquoted number 12345678901234567890 would print as 12345678901234567000; write it in quotes ("12345678901234567890") to print it as written' },
    // D77: a mark in the takeaway needs its closing "]", or its raw text would print; in another field it fails as any mark there does.
    { name: "unclosed-mark", marker: "takeaway:", field: "takeaway", reason: '":mark[" has no closing "]"; end the marked words with "]"' },
    { name: "unclosed-mark-elsewhere", marker: "- label: Chronic care :mark", field: "rows[0].label", reason: "a :mark is allowed only in the takeaway, where it draws the second part of the title; write these words without it" },
  ];
  for (const { name, marker, field, reason } of fieldErrors) {
    test(
      `${name}: the build fails with file, line, component, field and reason, and writes nothing`,
      () => {
        const source = fixtureSource(name);
        const run = folio("build", source);
        expect(run.exitCode).not.toBe(0);
        expect(run.stderr).toContain(`${source}:${lineOf(name, marker)}: component "ranked-bar-list", field "${field}": ${reason}\n`);
        expect(existsSync(join(workDir, name))).toBe(false);
      },
      BUILD_TIMEOUT_MS,
    );
  }

  test(
    "criterion 4: a one-pager with more rows than fit fails the overflow check, names the ranked bar list, and writes nothing",
    () => {
      const run = folio("build", fixtureSource("too-many-rows"));
      expect(run.exitCode).not.toBe(0);
      expect(run.stderr).toMatch(new RegExp(`^folio: build check "overflow" failed: page 1: component "ranked-bar-list" at line ${lineOf("too-many-rows", "```ranked-bar-list")} passes the bottom margin by \\d+\\.\\d mm$`, "m"));
      expect(existsSync(join(workDir, "too-many-rows"))).toBe(false);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "the worst case (16 rows, long labels, big values, a tie at the top, a 0) builds with every label and value in the PDF text",
    async () => {
      const run = folio("build", fixtureSource("worst-case"));
      expect(run.stderr).toBe("");
      expect(run.exitCode).toBe(0);
      const text = await pdfText(join(workDir, "worst-case", "worst-case.pdf"));
      // Long labels wrap (Craft floor: wrap before truncating); the PDF text joins the lines with a space. Equal values keep their source order.
      for (const words of [
        "Saint Bartholomew's Outpatient Department and Walk-in Minor Injuries Unit 1250000 North Bay telehealth triage line (calls answered within two hours) 1250000 Harbourside Community Health Centre, evening and weekend sessions 984321.75",
        "Ørestad Évaluation Clinic 7 Other 3 Old Town 0",
        "5,334,825.75 visits in total across every clinic, service and line in the network",
      ]) expect(text).toContain(words);
    },
    BUILD_TIMEOUT_MS,
  );

  test(
    "a deck slide with a ranked bar list builds: the PowerPoint file holds it as plain text, and the text parity check passes",
    async () => {
      const source = fixtureSource("deck");
      const run = folio("build", source);
      expect(run.stderr).toBe(`folio: ${source}:${lineOf("deck", "```ranked-bar-list")}: slide 1: region "statement": the PowerPoint file holds this ranked-bar-list as plain text\n`);
      expect(run.exitCode).toBe(0);
      expect(existsSync(join(workDir, "deck", "deck.pptx"))).toBe(true);
      // On a slide the number role is 1.5 times larger (D73) and the gap stays a spacing step, so the PDF text reader can read no space between the total and its caption.
      expect(await pdfText(join(workDir, "deck", "deck.pdf"))).toMatch(new RegExp(`${escape("Chronic care led 24,700")} ?${escape("visits in total Chronic care 14,900 Minor injury 9,800")}`));
    },
    BUILD_TIMEOUT_MS,
  );

  // T5: the Gulf drawing on an A4 one-pager (the visits fixture with its data keys written in), the worst case on a report page, and the deck slide.
  test("the ranked bar list on an A4 one-pager in Gulf equals its stored reference image", () => expectReferenceImages("ranked-bar-list/page", "ranked-bar-list-page-gulf"), BUILD_TIMEOUT_MS);
  test("the worst-case ranked bar list in Gulf equals its stored reference images", () => expectReferenceImages("ranked-bar-list/worst-case", "ranked-bar-list-worst-case-gulf"), BUILD_TIMEOUT_MS);
  test("the deck ranked bar list in Gulf equals its stored reference image", () => expectReferenceImages("ranked-bar-list/deck", "ranked-bar-list-deck-gulf"), BUILD_TIMEOUT_MS);
});
