/*
 * Code from upstream v0.1.16, apps/web/src/components/chat/composerPromptHistory.ts, cut down for dummyPlane.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */

/**
 * Earlier messages brought back into the field with the up and down arrows. Only what the person sent is recalled, and
 * a half-written message is never replaced.
 */
import type { ChatEntry } from "./reducer";

/** Where the arrows stand: the entry recalled, and its text as it was put in the field. */
export interface PastPosition {
  entryId: string;
  recalled: string;
}

/** A line dummyPlane hands a chat (a linked agent's message, a sub-agent's news) is sent as the person's, not typed by them. */
const HANDED = /^\[dummyPlane[\] ]/;

/** Without the blank lines around it. A first line's indentation is pasted code's, kept unless the text is a command. */
function recallable(text: string): string {
  const body = text.replace(/^\s*\n/, "").trimEnd();
  const flat = body.trimStart();
  return body.includes("\n") && !/^\/[\w:-]+(?:\s|$)/.test(flat) ? body : flat;
}

/** What the person sent, oldest first; the same words twice in a row are one step. */
function sentBefore(entries: readonly ChatEntry[]): PastPosition[] {
  const past: PastPosition[] = [];
  for (const entry of entries) {
    if (entry.kind !== "message" || entry.role !== "user" || HANDED.test(entry.text)) continue;
    const recalled = recallable(entry.text);
    if (!recalled) continue;
    if (past[past.length - 1]?.recalled === recalled) past.pop();
    past.push({ entryId: entry.id, recalled });
  }
  return past;
}

/**
 * What the field reads after an arrow: an older message (`up`) or a newer one (`down`), empty with a null position past
 * the newest. Null when the arrow does nothing here: the field holds text that was not recalled, or was edited since, or
 * there is nothing older.
 */
export function recallPrompt(
  entries: readonly ChatEntry[],
  position: PastPosition | null,
  direction: "up" | "down",
  field: string,
): { position: PastPosition | null; text: string } | null {
  const past = sentBefore(entries);
  let at = -1;
  if (position && position.recalled === field) {
    at = past.findIndex((one) => one.entryId === position.entryId);
    // The same words may stand under another id now (sent again since).
    if (at < 0) at = past.map((one) => one.recalled).lastIndexOf(field);
  }
  if (at < 0 && (direction === "down" || field !== "")) return null;
  const next = past[direction === "down" ? at + 1 : (at < 0 ? past.length : at) - 1];
  if (next) return { position: next, text: next.recalled };
  return direction === "down" ? { position: null, text: "" } : null;
}
