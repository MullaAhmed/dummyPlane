/**
 * What the engine last said of each project's switch, by its engine project id, so the line beside a chat, the node on
 * the canvas and Settings show one thing. Only what was read or answered is kept here: never what was clicked.
 */
import { createStore, useStore } from "zustand";

export const accessStore = createStore<{ on: Readonly<Record<string, boolean>> }>()(() => ({ on: {} }));

export const useAccess = (projectId: string | null): boolean | undefined => useStore(accessStore, (s) => (projectId === null ? undefined : s.on[projectId]));

export const heardAccess = (projectId: string, on: boolean) => accessStore.setState((s) => (s.on[projectId] === on ? s : { on: { ...s.on, [projectId]: on } }));
