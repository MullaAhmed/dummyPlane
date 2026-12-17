import { useMemo } from "react";
import { createStore, useStore } from "zustand";
import { getSetting, keepSettingAside, setSetting } from "@/ipc/db";
import { memoryFingerprint } from "./fingerprint";
import { readProjectSuggestions } from "./read";
import {
  EMPTY_PROJECT_SUGGESTIONS,
  MAX_DECIDED,
  MAX_KITS,
  MAX_TEAMS,
  MAX_WAITING,
  suggestionsKey,
  type DecidedRecord,
  type ProjectSuggestions,
  type Suggestion,
} from "./types";

/**
 * A project's suggestions (docs/design/suggestions.md), in dummyPlane's database under `suggestionsKey`: the waiting
 * ones, the fingerprints of the decided ones (never suggested again), and the detector's tallies. Writes of one project
 * go one after the other, each from the state as it stands then.
 */

type LoadStatus = "loading" | "ready" | "error";

interface SuggestionsState {
  byProject: Record<string, ProjectSuggestions>;
  status: Record<string, LoadStatus>;
}

export const suggestionsStore = createStore<SuggestionsState>()(() => ({ byProject: {}, status: {} }));

const reads = new Map<string, Promise<ProjectSuggestions>>();
const writes = new Map<string, Promise<unknown>>();

/** Reads a project's suggestions, once; a read that failed is tried again at the next call. */
export function loadSuggestions(projectId: string): Promise<ProjectSuggestions> {
  const state = suggestionsStore.getState();
  if (state.status[projectId] === "ready") return Promise.resolve(state.byProject[projectId] ?? EMPTY_PROJECT_SUGGESTIONS);
  const pending = reads.get(projectId);
  if (pending) return pending;
  suggestionsStore.setState((s) => ({ status: { ...s.status, [projectId]: "loading" } }));
  const read = (async () => {
    try {
      const raw = await getSetting<unknown>(suggestionsKey(projectId));
      const { value, leftOut } = readProjectSuggestions(raw);
      if (leftOut !== "none") await keepSettingAside(suggestionsKey(projectId), leftOut === "some");
      suggestionsStore.setState((s) => ({ byProject: { ...s.byProject, [projectId]: value }, status: { ...s.status, [projectId]: "ready" } }));
      return value;
    } catch (error) {
      suggestionsStore.setState((s) => ({ status: { ...s.status, [projectId]: "error" } }));
      throw error;
    } finally {
      reads.delete(projectId);
    }
  })();
  reads.set(projectId, read);
  return read;
}

/** The decided records past `MAX_DECIDED` go, the oldest first; tallies past their caps, the least recent first. */
export function pruned(value: ProjectSuggestions): ProjectSuggestions {
  const decided = value.decided.length > MAX_DECIDED ? value.decided.slice(-MAX_DECIDED) : value.decided;
  const cap = <T extends { last: number }>(record: Record<string, T>, max: number): Record<string, T> => {
    const entries = Object.entries(record);
    if (entries.length <= max) return record;
    return Object.fromEntries(entries.sort(([, a], [, b]) => b.last - a.last).slice(0, max));
  };
  return { ...value, decided, kits: cap(value.kits, MAX_KITS), teams: cap(value.teams, MAX_TEAMS) };
}

/**
 * Changes a project's suggestions from their state as it stands when the change runs (after the writes before it),
 * then saves them. `change` returns null to change nothing. Resolves with what it returned beside the new value.
 */
export function mutate<T>(projectId: string, change: (value: ProjectSuggestions) => { value: ProjectSuggestions; result: T } | null): Promise<T | undefined> {
  const before = writes.get(projectId) ?? Promise.resolve();
  const run = before
    .catch(() => undefined)
    .then(async () => {
      const current = await loadSuggestions(projectId);
      const next = change(current);
      if (!next) return undefined;
      // Nothing changed (a refusal): nothing to save.
      if (next.value === current) return next.result;
      const value = pruned(next.value);
      suggestionsStore.setState((s) => ({ byProject: { ...s.byProject, [projectId]: value } }));
      await setSetting(suggestionsKey(projectId), value);
      return next.result;
    });
  writes.set(projectId, run);
  return run;
}

/** Where a fingerprint stands in a project: waiting, decided, or never seen (null). */
export function stateOf(value: ProjectSuggestions, fingerprint: string): "waiting" | "accepted" | "dismissed" | null {
  const waiting = value.items.find((s) => s.fingerprint === fingerprint || (s.draft.kind === "memory" && s.draft.items.some((i) => i.fingerprint === fingerprint)));
  if (waiting) {
    if (waiting.fingerprint === fingerprint) return waiting.status === "new" ? "waiting" : "accepted";
    const item = waiting.draft.kind === "memory" ? waiting.draft.items.find((i) => i.fingerprint === fingerprint) : undefined;
    return item?.status === "new" ? "waiting" : (item?.status ?? "waiting");
  }
  return value.decided.find((d) => d.fingerprint === fingerprint)?.status ?? null;
}

export type SuggestionInput = Omit<Suggestion, "id" | "at" | "status">;

export type FileRefusal = "waiting" | "accepted" | "dismissed" | "tooMany";
export type FileOutcome = { filed: Suggestion } | { refused: FileRefusal };

type FiledListener = (projectId: string, suggestion: Suggestion) => void;
const filedListeners = new Set<FiledListener>();

/** Called with each suggestion filed (the toast, `./news.ts`). Returns the unsubscribe. */
export function onFiled(listener: FiledListener): () => void {
  filedListeners.add(listener);
  return () => filedListeners.delete(listener);
}

/**
 * Files a suggestion, refused when its fingerprint waits or was decided, or past `MAX_WAITING`. A memory suggestion
 * keeps only its edits never seen; with none left it is refused as its first edit stands.
 */
export async function fileSuggestion(projectId: string, input: SuggestionInput): Promise<FileOutcome> {
  const outcome = await mutate<FileOutcome>(projectId, (value) => {
    let draft = input.draft;
    let fingerprint = input.fingerprint;
    if (draft.kind === "memory") {
      const fresh = draft.items.filter((i) => stateOf(value, i.fingerprint) === null);
      if (fresh.length === 0) return { value, result: { refused: (stateOf(value, draft.items[0]?.fingerprint ?? "") ?? "waiting") as FileRefusal } };
      draft = { kind: "memory", items: fresh.map((i) => ({ ...i, status: "new" as const })) };
      fingerprint = memoryFingerprint(fresh.map((i) => i.fingerprint));
    }
    const known = stateOf(value, fingerprint);
    if (known) return { value, result: { refused: known } };
    if (value.items.filter((s) => s.status === "new").length >= MAX_WAITING) return { value, result: { refused: "tooMany" } };
    const filed: Suggestion = { ...input, draft, fingerprint, id: crypto.randomUUID(), at: Date.now(), status: "new" };
    return { value: { ...value, items: [...value.items, filed] }, result: { filed } };
  });
  const result = outcome ?? { refused: "waiting" as const };
  if ("filed" in result) for (const listener of filedListeners) listener(projectId, result.filed);
  return result;
}

/**
 * A waiting suggestion's draft, why and evidence brought up to date (a memory skill whose subject gained facts since it
 * was filed): only while it waits, never one decided. True when it changed.
 */
export function refreshWaiting(projectId: string, input: SuggestionInput): Promise<boolean | undefined> {
  return mutate(projectId, (value) => {
    const found = value.items.find((s) => s.fingerprint === input.fingerprint && s.status === "new");
    if (!found || JSON.stringify([found.draft, found.why, found.evidence]) === JSON.stringify([input.draft, input.why, input.evidence])) return null;
    const items = value.items.map((s) => (s === found ? { ...s, draft: input.draft, why: input.why, evidence: input.evidence, title: input.title } : s));
    return { value: { ...value, items }, result: true };
  });
}

const recordOf = (s: Pick<Suggestion, "fingerprint" | "kind" | "title">, status: "accepted" | "dismissed"): DecidedRecord => ({ fingerprint: s.fingerprint, kind: s.kind, title: s.title, status, at: Date.now() });

/**
 * The user's answer to a whole suggestion: it leaves the inbox and its fingerprint is kept (a memory suggestion's
 * edits still waiting are decided with it). Accepted with a follow-up, it stays, marked accepted, until that is
 * answered (`endFollowUp`). Resolves with the suggestion as it was, or undefined when it no longer waited.
 */
export function decideSuggestion(projectId: string, id: string, status: "accepted" | "dismissed", followUp?: "facts"): Promise<Suggestion | undefined> {
  return mutate(projectId, (value) => {
    const found = value.items.find((s) => s.id === id);
    if (!found) return null;
    const records: DecidedRecord[] = [recordOf(found, status)];
    if (found.draft.kind === "memory") {
      for (const item of found.draft.items) if (item.status === "new") records.push({ fingerprint: item.fingerprint, kind: "memory", title: found.title, status, at: Date.now() });
    }
    const items = followUp && status === "accepted" ? value.items.map((s) => (s.id === id ? { ...s, status: "accepted" as const, followUp } : s)) : value.items.filter((s) => s.id !== id);
    return { value: { ...value, items, decided: [...value.decided, ...records] }, result: found };
  });
}

/** A follow-up answered: the accepted suggestion leaves the inbox. */
export function endFollowUp(projectId: string, id: string): Promise<boolean | undefined> {
  return mutate(projectId, (value) => (value.items.some((s) => s.id === id) ? { value: { ...value, items: value.items.filter((s) => s.id !== id) }, result: true } : null));
}

/**
 * One memory edit decided: its fingerprint is kept, and once every edit of the suggestion is decided, the suggestion
 * leaves the inbox too (accepted when any edit was). Resolves with the suggestion as it is now, or undefined.
 */
export function decideMemoryItem(projectId: string, id: string, itemFingerprint: string, status: "accepted" | "dismissed"): Promise<Suggestion | undefined> {
  return mutate(projectId, (value) => {
    const found = value.items.find((s) => s.id === id);
    if (!found || found.draft.kind !== "memory") return null;
    const target = found.draft.items.find((i) => i.fingerprint === itemFingerprint && i.status === "new");
    if (!target) return null;
    const items = found.draft.items.map((i) => (i === target ? { ...i, status } : i));
    const updated: Suggestion = { ...found, draft: { kind: "memory", items } };
    const records: DecidedRecord[] = [{ fingerprint: itemFingerprint, kind: "memory", title: found.title, status, at: Date.now() }];
    const done = items.every((i) => i.status !== "new");
    if (done) records.push(recordOf(found, items.some((i) => i.status === "accepted") ? "accepted" : "dismissed"));
    const list = done ? value.items.filter((s) => s.id !== id) : value.items.map((s) => (s.id === id ? updated : s));
    return { value: { ...value, items: list, decided: [...value.decided, ...records] }, result: updated };
  });
}

/** Forgets a decision, as an Undo of the user's answer: the suggestion back in the inbox as it was, its records gone. */
export function restoreSuggestion(projectId: string, suggestion: Suggestion): Promise<boolean | undefined> {
  return mutate(projectId, (value) => {
    const fingerprints = new Set([suggestion.fingerprint, ...(suggestion.draft.kind === "memory" ? suggestion.draft.items.filter((i) => i.status === "new").map((i) => i.fingerprint) : [])]);
    const decided = value.decided.filter((d) => !fingerprints.has(d.fingerprint));
    const items = [...value.items.filter((s) => s.id !== suggestion.id), suggestion].sort((a, b) => a.at - b.at);
    return { value: { ...value, items, decided }, result: true };
  });
}

const NONE: readonly Suggestion[] = [];

/** What the inbox shows of a project: waiting suggestions, and accepted ones with a follow-up, oldest first. */
export function useSuggestions(projectId: string | null): readonly Suggestion[] {
  const value = useStore(suggestionsStore, (s) => (projectId ? s.byProject[projectId] : undefined));
  return useMemo(() => (value?.items.length ? value.items : NONE), [value]);
}

/** How many wait for an answer: the tab's count. */
export function useWaitingCount(projectId: string | null): number {
  return useStore(suggestionsStore, (s) => (projectId ? (s.byProject[projectId]?.items.filter((i) => i.status === "new").length ?? 0) : 0));
}

/** Forgets every project's suggestions (tests). */
export function resetSuggestions() {
  reads.clear();
  writes.clear();
  filedListeners.clear();
  suggestionsStore.setState({ byProject: {}, status: {} });
}
