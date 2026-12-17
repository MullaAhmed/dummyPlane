import { createElement } from "react";
import { Lightbulb } from "lucide-react";
import { toast } from "sonner";
import { messages } from "@/i18n";
import { openMemory } from "@/memory/memoryStore";
import { suggestionsMessages } from "./messages";
import { onFiled } from "./store";
import type { Suggestion } from "./types";

/**
 * What the user is told of a new suggestion (docs/design/suggestions.md): one quiet toast per project, with Review,
 * which opens the inbox; never a modal, nothing in the bell (the inbox's tab counts what waits). A burst (the analyst
 * filing several) is one toast that counts them. Nothing while the inbox of that project is on screen.
 */

/** Arrivals this close together are told in one toast. */
export const BURST_MS = 30_000;

const recent = new Map<string, { count: number; at: number }>();

/** The inboxes on screen, by project: their own arrivals need no toast. */
const open = new Map<string, number>();

/** The inbox of `projectId` is on screen until the returned function is called. */
export function inboxShown(projectId: string): () => void {
  open.set(projectId, (open.get(projectId) ?? 0) + 1);
  return () => {
    const left = (open.get(projectId) ?? 1) - 1;
    if (left > 0) open.set(projectId, left);
    else open.delete(projectId);
  };
}

const toastId = (projectId: string) => `suggestions:${projectId}`;

/** Tells one new suggestion: the toast of the burst it belongs to, counted. */
export function toldFiled(projectId: string, suggestion: Suggestion, now = Date.now()): void {
  try {
    if (open.has(projectId)) return;
    const before = recent.get(projectId);
    const count = before && now - before.at <= BURST_MS ? before.count + 1 : 1;
    recent.set(projectId, { count, at: now });
    const t = messages(suggestionsMessages).toast;
    toast(count === 1 ? suggestion.title : t.many(count), {
      id: toastId(projectId),
      // Given even when there is none: sonner merges a toast into the one it replaces.
      description: count === 1 ? t.one : undefined,
      icon: createElement(Lightbulb, { "aria-hidden": true, className: "size-4 text-dp-text-2" }),
      action: { label: t.review, onClick: () => openMemory("suggestions") },
    });
  } catch (error) {
    console.warn("suggestion not told", error);
  }
}

/** From boot: every suggestion filed is told. */
export function installSuggestionNews(): () => void {
  return onFiled(toldFiled);
}

/** Forgets the bursts and the open inboxes (tests). */
export function resetSuggestionNews() {
  recent.clear();
  open.clear();
}
