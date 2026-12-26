/**
 * What dummyPlane itself handed an agent, kept so that a conversation read back from a saved session still tells it from
 * the person's words. A CLI's transcript marks nothing of who typed a line (measured on Claude Code 2.1.352: an app
 * line and the person's carry the same `promptSource`, "typed" in a terminal and "sdk" in a chat, and the same
 * `turnOrigin`), and the engine imports such a session with `creationSource` "server" on every message. So the app
 * keeps a mark of each line it hands, here: a hash keyed by a secret of this app's own storage, which no agent reads, of
 * the line's words. Words alone never make a mark: only the app writes one, as it hands the line.
 *
 * `line`: the whole message is dummyPlane's (another agent's message, a report, a task, a notice). `note`: dummyPlane put
 * its note ("Your last turn was stopped...") before the person's words: the note is the app's, the rest the person's.
 *
 * `files`: the person's words went with files of these names (`./attached.ts`): the lines the engine wrote after them for the
 * agent are not the person's.
 *
 * Only for showing who wrote an imported message, never a permission: nothing but `./sender.ts` and the chat page's
 * question (`@/chat/client/bridge`) reads them (handed.test.ts holds it). Three limits, accepted (2026-12-23):
 * - a line dummyPlane did hand, repeated whole (pasted again, in that chat or another, or put back whole into an edited
 *   transcript), still reads as handed: the marks are global, not per chat; it repeats words, never makes new ones;
 * - the seed lies in the WebView's storage on disk, which dummyPlane's guard does not cover: whatever has the person's
 *   files can read it, as it can rewrite transcripts and app state anyway;
 * - a note is marked with its message: the same note and message pasted whole read as the app's note again.
 */

export type Handed = "line" | "note" | "files";

const KEY = "dp.handed";
/** The newest marks kept: a few weeks of a busy project's lines. */
const KEEP = 5000;

interface Kept {
  seed: [number, number];
  marks: [string, Handed][];
}

let kept: { seed: [number, number]; marks: Map<string, Handed> } | null = null;

function randomSeed(): number {
  const one = new Uint32Array(1);
  crypto.getRandomValues(one);
  return one[0]!;
}

function load() {
  if (kept) return kept;
  let read: Partial<Kept> | null = null;
  try {
    read = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Kept> | null;
  } catch {
    read = null;
  }
  const seed = Array.isArray(read?.seed) && read.seed.length === 2 && read.seed.every((n) => Number.isInteger(n)) ? (read.seed as [number, number]) : ([randomSeed(), randomSeed()] as [number, number]);
  const marks = new Map<string, Handed>();
  for (const [hash, kind] of Array.isArray(read?.marks) ? read.marks : []) if (typeof hash === "string" && (kind === "line" || kind === "note" || kind === "files")) marks.set(hash, kind);
  kept = { seed, marks };
  return kept;
}

function save() {
  if (!kept) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ seed: kept.seed, marks: [...kept.marks] } satisfies Kept));
  } catch {
    // No storage: the marks hold for this run only.
  }
}

/** Claude Code wraps a long paste in `<pasted_content id="...">`, and closes it with the same id: its own mark, not words. */
const PASTED = /<pasted_content(?: id="[^"\n]*")?>\n?([\s\S]*?)\n?<\/pasted_content(?: id="[^"\n]*")?>/g;

/** The words as the person or the agent wrote them, without the wrappers a CLI's transcript adds around a paste. */
export function unwrapPasted(text: string): string {
  return text.includes("<pasted_content") ? text.replace(/\r\n?/g, "\n").replace(PASTED, "$1") : text;
}

/** The same words however they came back: a terminal's line ends, a paste's wrapper, the blank around them. */
const normal = (text: string) => unwrapPasted(text).replace(/\r\n?/g, "\n").trim();

/** cyrb53, run twice under the two secret seeds: 106 bits nobody without the seeds can aim at. */
function hashOf(text: string, [a, b]: [number, number]): string {
  const one = (seed: number) => {
    let h1 = 0xdeadbeef ^ seed;
    let h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < text.length; i++) {
      const ch = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  };
  return `${one(a)}.${one(b)}.${text.length.toString(36)}`;
}

/** Marks `text` as handed by dummyPlane, as `kind`. A line keeps `line` if it was marked so before. */
export function markHanded(text: string, kind: Handed = "line") {
  const words = normal(text);
  if (!words) return;
  const { seed, marks } = load();
  const hash = hashOf(words, seed);
  const was = marks.get(hash);
  marks.delete(hash);
  marks.set(hash, was === "line" ? "line" : kind);
  while (marks.size > KEEP) marks.delete(marks.keys().next().value!);
  save();
}

/** What dummyPlane handed of `text`, if it did. */
export function handedAs(text: string): Handed | null {
  const words = normal(text);
  if (!words) return null;
  const { seed, marks } = load();
  return marks.get(hashOf(words, seed)) ?? null;
}

/** Words and the names of their files as one: a control character no message holds sets it apart from any words. */
const withNames = (text: string, names: readonly string[]) => `\u0001files\u0001${names.join("\u0001")}\u0001${normal(text)}`;

/** Marks that `text` went to an agent with files of these names, in this order. */
export const markSentFiles = (text: string, names: readonly string[]) => markHanded(withNames(text, names), "files");

/** Whether this app sent those words with files of those names. */
export const sentWithFiles = (text: string, names: readonly string[]): boolean => handedAs(withNames(text, names)) === "files";

/** For tests: forgets the marks and the seeds in memory. */
export function resetHandedForTests() {
  kept = null;
}
