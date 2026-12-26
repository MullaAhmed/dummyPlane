import { createStore, useStore } from "zustand";
import { messages } from "@/i18n";
import { getSetting, setSetting } from "@/ipc/db";
import { toastError } from "@/lib/errorToast";
import { workspacesStore } from "@/store/workspaces";
import { memoryMessages } from "./messages";

/** What the Memory tab shows: the memory at a glance, the user's instructions, what agents learned, the project's notes, or the suggestions' inbox. */
export type MemoryView = "overview" | "instructions" | "learned" | "notes" | "suggestions";

const VIEWS: readonly MemoryView[] = ["overview", "instructions", "learned", "notes", "suggestions"];
const isView = (value: unknown): value is MemoryView => VIEWS.includes(value as MemoryView);

interface MemoryUi {
  /** Null until the saved one is read: the tab opens where it was left, in this session or the last. */
  view: MemoryView | null;
  /** Goes up each time the memory's files change through dummyPlane (an agent's tool, the tab itself): what is on screen reads them again. */
  revision: number;
  /** The project whose memory changed last. */
  changedIn: string | null;
}

/** Light on purpose: the rail, the palette and the agent tools import it, the tab's editors stay out of the first load. */
export const memoryStore = createStore<MemoryUi>()(() => ({ view: null, revision: 0, changedIn: null }));

export const useMemoryUi = <T,>(selector: (state: MemoryUi) => T) => useStore(memoryStore, selector);

const VIEW_KEY = "memory.view";

/** The view the tab was left on, read once; the Overview the first time. */
export async function loadMemoryView(): Promise<void> {
  if (memoryStore.getState().view !== null) return;
  const saved = await getSetting<unknown>(VIEW_KEY).catch(() => null);
  // A view chosen while the setting was read stands.
  if (memoryStore.getState().view === null) memoryStore.setState({ view: isView(saved) ? saved : "overview" });
}

export function showMemoryView(view: MemoryView) {
  if (memoryStore.getState().view === view) return;
  memoryStore.setState({ view });
  void setSetting(VIEW_KEY, view).catch((error: unknown) => console.warn("memory view not saved", error));
}

/** The files of project `projectId`'s memory changed, on screen or not: the open views read them again. */
export const memoryChanged = (projectId: string) => memoryStore.setState((s) => ({ revision: s.revision + 1, changedIn: projectId }));

/** The project's memory, in its workspace tab: created the first time, selected after; on `view` when one is asked for. */
export function openMemory(view?: MemoryView) {
  if (view) showMemoryView(view);
  void workspacesStore
    .getState()
    .openNotes()
    .catch((error: unknown) => toastError(messages(memoryMessages).openFailed, { error }));
}
