import { lookupKey, TEXT_REFERENCE_NAME, type DataFile } from "./data-file";
import { FolioError } from "./errors";
import type { Kit } from "./kit";

// D118: the kit's voice file bans items, such as the em dash. The check reads
// the source as written, line by line, so it covers all printed text and the
// speaker notes in one pass: a paragraph, a heading, a component field, a
// table cell, a caption. A data value prints where it is referenced, so a
// banned item in a data value fails at the line of its reference.

/** A data reference in running text (:data[key]) or in a fenced body (!data key). */
const DATA_REFERENCE = new RegExp(`:${TEXT_REFERENCE_NAME}\\[([^\\]]*)\\]|!data\\s+([^\\s,\\]}#]+)`, "g");

/** Fails a build. Its message holds one "file:line: voice: ..." line per banned item found, in source order. */
export class VoiceError extends FolioError {}

/** Throws a VoiceError when a line of the source, or a data value that a line references, holds an item the kit's voice file bans. */
export function checkVoice(text: string, kit: Kit, data: DataFile | undefined, file: string): void {
  const voice = kit.voice;
  if (voice === undefined || voice.banned.length === 0) return;
  const bannedBy = `banned by kit "${kit.name}" (${voice.path})`;
  const found: string[] = [];
  text.split("\n").forEach((line, i) => {
    const at = `${file}:${i + 1}: voice:`;
    for (const item of voice.banned) if (line.includes(item)) found.push(`${at} ${JSON.stringify(item)} is ${bannedBy}`);
    for (const match of line.matchAll(DATA_REFERENCE)) {
      const key = (match[1] ?? match[2] ?? "").trim();
      const value = lookupKey(data, key);
      // A missing key fails in the source check with its own reason.
      if (!value.ok) continue;
      for (const item of voice.banned) if (value.value.includes(item)) found.push(`${at} data key "${key}" holds ${JSON.stringify(item)}, ${bannedBy}`);
    }
  });
  if (found.length > 0) throw new VoiceError(found.join("\n"));
}
