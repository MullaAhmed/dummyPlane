import { createStore, useStore } from "zustand";

interface NotesUi {
  /** The group whose notes are being chosen. */
  attaching: string | null;
}

/** Light on purpose: the palette and the group menu import it, CodeMirror stays out of the first load. The notes themselves open in the Memory tab (`@/memory/memoryStore`). */
export const notesStore = createStore<NotesUi>()(() => ({ attaching: null }));

export const useNotesUi = <T,>(selector: (state: NotesUi) => T) => useStore(notesStore, selector);

export const openGroupNotes = (groupId: string) => notesStore.setState({ attaching: groupId });
export const closeGroupNotes = () => notesStore.setState({ attaching: null });
