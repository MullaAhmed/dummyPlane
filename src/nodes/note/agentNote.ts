import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { sceneAccess } from "@/agents/sceneAccess";
import { signalEntrance } from "@/canvas/entranceSignal";
import { nodesStore } from "@/store/nodes";
import { AGENT_NOTE, notesOf } from "./link";

/**
 * An agent's own quick note (quick_note): a few short lines beside its terminal
 * saying what it is on, which it writes when it starts a task and again when
 * it finishes. Its element's `customData.agentNote` marks it: each call
 * replaces that note's text, the user's own notes beside the terminal are
 * never touched, and a note the user deleted is written anew.
 */

/** The mark on an agent's own note, in its element's `customData`: kept in ./link.ts, which the placement reads without this module's imports. */
export { AGENT_NOTE };

/** Most words in one sentence: under five. */
export const NOTE_WORDS = 4;
/** Most lines: the task's name and a few notes. */
export const NOTE_LINES = 6;
/** Most characters in all. */
export const NOTE_CHARS = 300;

export const isAgentNote = (element: ExcalidrawElement) => element.customData?.[AGENT_NOTE] === true;

/** The agent's own note beside `hostId`, among the live ones; null when it has none. */
export function agentNoteOf(elements: readonly ExcalidrawElement[], hostId: string): string | null {
  return notesOf(elements, hostId).find(isAgentNote)?.id ?? null;
}

/** A sentence's words: what holds a letter or a digit (a dash, an arrow are not words). */
const wordsOf = (sentence: string) => sentence.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word));

/** The sentences of a text: one or more per line, a line cut after . ! ? ; or : */
export function sentencesOf(text: string): string[] {
  return text
    .split("\n")
    .flatMap((line) => line.split(/(?<=[.!?;:])\s+/))
    .map((sentence) => sentence.trim())
    .filter((sentence) => wordsOf(sentence).length > 0);
}

export type NoteCheck = { text: string } | { error: "empty" | "lines" | "chars" } | { error: "words"; sentences: string[] };

/**
 * An agent's note as it will be written: its lines trimmed, the blank ones
 * dropped. Refused when empty, past NOTE_LINES or NOTE_CHARS, or when a
 * sentence has more than NOTE_WORDS words (those are named, to shorten).
 */
export function checkAgentNote(raw: unknown): NoteCheck {
  const lines = (typeof raw === "string" ? raw : "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const text = lines.join("\n");
  if (!text) return { error: "empty" };
  if (lines.length > NOTE_LINES) return { error: "lines" };
  if (text.length > NOTE_CHARS) return { error: "chars" };
  const long = sentencesOf(text).filter((sentence) => wordsOf(sentence).length > NOTE_WORDS);
  return long.length > 0 ? { error: "words", sentences: long } : { text };
}

/** Most words a note seeded from a prompt quotes (`seedNoteText`), and most characters. */
export const SEED_WORDS = 6;
export const SEED_CHARS = 40;

/**
 * What an agent's note says from the user's first prompt until the agent writes
 * its own: the prompt's first words, its markup and pasted-image markers left
 * out, a link by its site's name, a sentence's first letter raised. Null when
 * no word is left (an image alone).
 */
export function seedNoteText(prompt: string): string | null {
  const words = prompt
    .replace(/\[(?:Image|Pasted text) #\d+[^\]]*\]/g, " ")
    .replace(/<\/?[A-Za-z][\w-]*(?:\s[^>]*)?>/g, " ")
    .replace(/https?:\/\/(?:www\.)?([^\s/?#]+)\S*/g, "$1")
    .split(/\s+/)
    .filter((word) => /[\p{L}\p{N}]/u.test(word));
  if (words.length === 0) return null;
  let text = "";
  for (const word of words.slice(0, SEED_WORDS)) {
    const next = text ? `${text} ${word}` : word;
    if (next.length > SEED_CHARS) break;
    text = next;
  }
  // A first word past the limit is cut in it.
  if (!text) text = words[0].slice(0, SEED_CHARS - 1);
  const cut = text.length < words.join(" ").length;
  // A sentence starts with a capital; a site's name or a path keeps its own case.
  const first = /^\S*[./\\]\S/.test(text) ? text : `${text[0].toUpperCase()}${text.slice(1)}`;
  return `${first}${cut ? "…" : ""}`;
}

/** The agents whose note dummyPlane seeded from their first prompt, and its text, until the agent writes its own. */
const seeds = new Map<string, string>();

/**
 * Whether the agent `hostId`'s note, which read `before`, still showed its
 * seed: the agent's first write then makes the note its own, as if new. The
 * seed is forgotten either way.
 */
export function takeSeed(hostId: string, before: string | undefined): boolean {
  const seed = seeds.get(hostId);
  seeds.delete(hostId);
  return seed !== undefined && seed === before;
}

/** Calls run one at a time: two calls of one turn would each find no note and add two. */
let chain: Promise<unknown> = Promise.resolve();

/**
 * Writes `text` in the agent `hostId`'s own note: replaces its text, or adds
 * the note beside its terminal, neither brought into view nor given the
 * keyboard (the user may be typing elsewhere). Null when its terminal is on no
 * loaded canvas.
 */
export function writeAgentNote(hostId: string, text: string): Promise<"updated" | "created" | null> {
  const run = chain.then(() => writeNow(hostId, text));
  chain = run.catch(() => undefined);
  return run;
}

/**
 * Seeds the agent `hostId`'s note with `text` when the user's first prompt
 * reaches it, so that a note stands beside it at once, before the agent
 * writes its own (quick_note replaces it). Queued with the agent's own
 * writes: a quick_note that comes at once neither adds a second note nor is
 * overwritten. Only where the agent has no note yet: a resumed agent keeps
 * the one it wrote. Seen arriving, with no word to the user and no Undo of
 * its own. Says whether it was written, or why not.
 */
export function seedAgentNote(hostId: string, text: string): Promise<"written" | "hasNote" | "noCanvas"> {
  const run = chain.then(async () => {
    const record = nodesStore.getState().nodes[hostId];
    const scene = record ? sceneAccess(record.workspaceId) : null;
    if (!scene?.elements().some((e) => e.id === hostId && !e.isDeleted)) return "noCanvas" as const;
    if (agentNoteOf(scene.elements(), hostId)) return "hasNote" as const;
    const { addNote } = await import("./notes");
    const noteId = await addNote(hostId, { text, mark: { [AGENT_NOTE]: true }, focus: false });
    if (!noteId) return "noCanvas" as const;
    seeds.set(hostId, text);
    signalEntrance(noteId);
    return "written" as const;
  });
  chain = run.catch(() => undefined);
  return run;
}

async function writeNow(hostId: string, text: string): Promise<"updated" | "created" | null> {
  const record = nodesStore.getState().nodes[hostId];
  const scene = record ? sceneAccess(record.workspaceId) : null;
  // Its terminal off the canvas (closed, never drawn): no row is made for a note that would stand nowhere.
  if (!scene?.elements().some((e) => e.id === hostId && !e.isDeleted)) return null;
  const existing = agentNoteOf(scene.elements(), hostId);
  if (existing && nodesStore.getState().nodes[existing]?.kind === "note") {
    nodesStore.getState().update(existing, { text });
    return "updated";
  }
  // Loaded when asked, as the menu's "Quick note" loads it (`./quickNote`).
  const { addNote } = await import("./notes");
  const noteId = await addNote(hostId, { text, mark: { [AGENT_NOTE]: true }, focus: false });
  if (!noteId) return null;
  // It comes in once, as a go-ahead's nodes do: a note nobody asked for is seen arriving.
  signalEntrance(noteId);
  return "created";
}
