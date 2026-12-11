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
