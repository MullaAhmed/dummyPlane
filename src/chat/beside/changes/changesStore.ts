import { createStore, useStore } from "zustand";
import type { KeptComment } from "./view";

/** What the changes pane keeps while the app runs, across panes, chats and views: the comments not sent yet, and "Hide spaces". */
interface ChangesState {
  hideSpaces: boolean;
  /** By chat (node id). */
  comments: Readonly<Record<string, readonly KeptComment[]>>;
}

export const changesStore = createStore<ChangesState>()(() => ({ hideSpaces: false, comments: {} }));

export const useChangesStore = <T,>(selector: (state: ChangesState) => T): T => useStore(changesStore, selector);

export const NO_COMMENTS: readonly KeptComment[] = [];

const change = (nodeId: string, next: (list: readonly KeptComment[]) => readonly KeptComment[]) =>
  changesStore.setState((s) => ({ comments: { ...s.comments, [nodeId]: next(s.comments[nodeId] ?? NO_COMMENTS) } }));

/** A new comment, or the new words of one of the same id. */
export const keepComment = (nodeId: string, kept: KeptComment) =>
  change(nodeId, (list) => (list.some((one) => one.comment.id === kept.comment.id) ? list.map((one) => (one.comment.id === kept.comment.id ? kept : one)) : [...list, kept]));

export const removeComment = (nodeId: string, id: string) => change(nodeId, (list) => list.filter((one) => one.comment.id !== id));

/** Those sent: one written while they were going stays. */
export const dropComments = (nodeId: string, sent: ReadonlySet<string>) => change(nodeId, (list) => list.filter((one) => !sent.has(one.comment.id)));
