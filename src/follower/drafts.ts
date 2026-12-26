/**
 * The texts changed in this browser and not saved yet, each against the version on the PC it was read at (`@/studio/
 * fileSession`, as the window's own editor). They are kept outside their pages: another file, another page or a cut loses
 * none. Closing the tab asks first.
 */
import { createStore, useStore } from "zustand";
import { createFileSession, isDirty, type FileSession, type StudioIo } from "@/studio/fileSession";

const sessions = new Map<string, FileSession>();
const draftsStore = createStore<{ dirty: ReadonlySet<string> }>()(() => ({ dirty: new Set() }));

const hold = (event: BeforeUnloadEvent) => {
  if (draftsStore.getState().dirty.size > 0) event.preventDefault();
};

/** The session of the text `file` under `key`, read from the PC the first time. */
export function draftOf(key: string, file: string, io: StudioIo): FileSession {
  const known = sessions.get(key);
  if (known) return known;
  if (sessions.size === 0) window.addEventListener("beforeunload", hold);
  const session = createFileSession(io);
  sessions.set(key, session);
  session.subscribe((state) => {
    const { dirty } = draftsStore.getState();
    if (dirty.has(key) === isDirty(state)) return;
    const next = new Set(dirty);
    if (!next.delete(key)) next.add(key);
    draftsStore.setState({ dirty: next });
  });
  void session.getState().open(file);
  return session;
}

/** Lets go of it, its unsaved words too. */
export function dropDraft(key: string) {
  sessions.get(key)?.getState().dropFile();
  sessions.delete(key);
  if (sessions.size === 0) window.removeEventListener("beforeunload", hold);
}

export const hasDraft = (key: string) => draftsStore.getState().dirty.has(key);
/** The keys of the texts with unsaved changes. */
export const useDrafts = () => useStore(draftsStore, (s) => s.dirty);
