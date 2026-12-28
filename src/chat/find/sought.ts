import { createContext, useContext } from "react";
import { createStore, useStore } from "zustand";

/**
 * The words find goes to, by the id they are drawn under (`data-find`), told to the rows that fold: the one that holds
 * them opens, and stays open. `n` counts the askings, so a row the person closed opens again when find comes back to it.
 */
export interface Sought {
  id: string;
  n: number;
}

export const createSought = () => createStore<{ sought: Sought | null }>(() => ({ sought: null }));
export type SoughtStore = ReturnType<typeof createSought>;

/** Outside a card with find, nothing is ever sought. */
const NOTHING = createSought();
export const SoughtContext = createContext<SoughtStore>(NOTHING);

/** What is sought, when it is one of `ids`: a row that holds none of it is not drawn again. */
export function useSought(ids: readonly string[]): Sought | null {
  return useStore(useContext(SoughtContext), ({ sought }) => (sought && ids.includes(sought.id) ? sought : null));
}
