---
name: folio
description: "folio: designed documents and decks from Markdown, as PDF and PowerPoint. Use when making or rebuilding a report, one-pager or deck, writing a deck from a document, needing a component or variant folio lacks, converting a press document, or making a brand kit."
---

# folio

folio turns a Markdown **source** into a **document** (A4 pages) or a **deck** (16:9 slides). The **style** sets every colour, font and shape; the source holds only words, numbers and **components**. Each build prints a PDF, an HTML file and one PNG **page image** per page; a deck build also writes an editable PowerPoint file.

## Branches

Read the reference file of your branch before step 2, then come back to the steps.

- The owner names a brand or asks for a **brand kit**: [brand-kit.md](brand-kit.md).
- A **deck** made from an existing document: [deck-from-document.md](deck-from-document.md).
- The content needs a component or a **variant** that `folio describe` does not list: [new-component.md](new-component.md).
- The source is an old press document (front matter with `template:`, HTML `<div class=...>` blocks): [convert-press.md](convert-press.md).

## Steps

### 1. Install check

Run `folio doctor`.

Done when it exits 0 and every line starts with `ok:`. When the shell finds no `folio` command, run `bun <this skill's folder>/../src/cli.ts doctor` instead: its first line names the command that puts `folio` on PATH. A line that starts with `folio:` names what failed; when it ends with a command, run that command, then run `folio doctor` again. A line with no command goes into the report; stop there.

### 2. Choose the document type and the style

The **document type** sets the page model. A report is a flow document: content runs on and folio breaks the pages. A one-pager is one fixed page; a deck is one fixed page per slide: the author decides what is on each page, and a page that overflows fails the build. The shipped styles are the `style` lines of `folio doctor`. To show the owner a style, run `folio sample <style>`: it builds the style's **sample sheet** in `./<style>-sample/`.

A page count in the brief is a length target: the cover is page 1, and folio breaks the pages of a flow document, so fit the content to the target with real material only.

Done when the type and the style are both named, by the owner's brief or by the owner's answer. Ask the owner once, in one question, for each one the brief leaves out.

### 3. Write the source

Start the source with this front matter, then the body in Markdown:

```yaml
---
type: report
style: gulf
title: Clinic waiting times
date: November 2026
status: Draft
confidentiality: Internal
---
```

Choose each component by its content: `folio describe` lists every component and slide layout with its purpose; `folio describe <component>` prints its fields, its variants and one example that builds. Copy the form from that example. The style picks the variant of each component; the source picks the component and fills its fields. In a document, the front matter title is the document title; open each section with a `##` heading, because the contents list and the running header read that level. Write a deck slide by slide, each slide in a **slide layout** that `folio describe` lists. A **data table** is a plain Markdown pipe table, and a **picture** is a Markdown image; `folio describe` with no name says where each builds. On a deck, a table goes in the `:::table` region of a `data-table` slide. On a deck, a picture stands alone in a slide region. A picture comes from the owner or is made with the imagegen skill: save its PNG or JPEG file beside the source, and write its path relative to the source. Give each picture a description of what it shows; it is the alternative text, and the build fails on an empty one. To take numbers from a data file, name it with the front matter key `data`; `folio describe` of a fenced component shows how a field takes a value by key.

Defaults when the brief is silent, each recorded in the step 7 report:

- `date`: the current month; `status`: Draft.
- Each optional field keeps its default; set one only when the brief asks for it (a cover label replaces the confidentiality mark).
- The cover's stat items carry the key numbers, so the body opens with new facts.

Write the source in Markdown and components only; the build rejects raw HTML. Apply the **craft floor** below while you write.

Done when every block in the source is plain Markdown or a component that `folio describe` lists, every number in it comes from the owner's material or the data file, and every picture is a file from the owner or the imagegen skill.

### 4. Build

Run `folio build <source.md>`. Add `--style <name or path>` only to override the front matter style.

The outputs go to a folder beside the source, named after the source: `<name>.pdf`, `<name>.html`, `<name>-page-<n>.png`, and for a deck `<name>.pptx`. A failed build leaves the output folder as it was and prints one `folio:` line per problem with the file, the line, the component, the field and the reason: fix each named line, then build again. On a deck build, a `folio:` line that says a block is held as plain text in the PowerPoint file is a notice, not a failure: note it for the report.

Done when `folio build` exits 0.

### 5. Look at every page image

List the output folder first. Read every `<name>-page-<n>.png` in it, in page order, with your image reader. The build has already checked fonts, page size, overflow, contrast and empty values; the page image shows what those checks cannot. On each page, look for:

- a heading at the foot of a page with its text on the next page;
- a last page that holds only a few lines (a flow document's last page may end part way down), or a fixed page with a large empty band;
- a chart whose **takeaway** does not say what the bars show;
- one fact said twice in a row: a heading right above a takeaway that says the same, or a cover tile repeated in a stat row;
- **page furniture** (running header, footer, page number) that is missing or names the wrong title;
- each rule of the craft floor.

Done when you have read each `<name>-page-<n>.png` the folder lists, the count of images read equals the count listed, and you hold a list of problems with the page number of each, or the words "no problems".

### 6. Fix

Fix each problem in the source: cut or move content, change the order, choose another component, or split a fixed page into two. Then go back to step 4.

Done when a full pass of step 5 finds no problems, or each problem left is one that the source cannot fix (most often a component or variant that the **catalogue** lacks: see Branches), and you have a note on why for the report.

### 7. Report

Report the output folder, the page count, each default you took, each `folio:` notice, and each problem left with its page.

Done when the report names every output file and every problem left.

## Craft floor

Each rule names the design skill it came from (D48).

- **Answer first.** Open with the finding or the decision; order sections, cards and stats by importance. (better-layout: Order by importance)
- **Real numbers.** Write each number as the owner's material writes it, with its unit and period; leave a number out when the material lacks it. When a component takes a plain number and the material writes a mixed form (2 h 40 min), convert to one unit, put it in the component's unit field, and keep the owner's form in the takeaway or text. (design-craft: Craft floor, fake proof)
- **One lead number.** In a set of stats, let the one number that carries the message lead, with its context beside it. (design-craft: Craft floor, one prominent metric with context)
- **The page explains itself.** Each heading and each sentence adds a fact that the page does not already show. (design-craft: Let the UI explain itself)
- **Plain words.** Choose words a tired reader gets on the first pass; delete each word that does no work. (better-writing: Plain words over clever ones)
- **Headings in order.** Use heading levels in sequence, each part one level under its section. (better-accessibility: Structure is navigation)
- **Fit by cutting.** When a fixed page overflows, cut words or move content to a new page or slide; the style keeps its type sizes. (branded-docs: Fixed canvas)
