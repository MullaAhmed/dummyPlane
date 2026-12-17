/*
 * Storybook's `zustand` for the app's own modules (main.ts resolves `zustand` here for files under src/ only): the real
 * zustand, but every store made is kept, so `resetStores()` puts each back to the state it was made with before every
 * story. Stories never see what the story before them left behind, whichever store it was.
 */
import { useStore } from "zustand/react";
import { createStore as createRealStore, type StateCreator, type StoreApi } from "zustand/vanilla";

export * from "zustand/vanilla";
export * from "zustand/react";

const stores = new Set<StoreApi<unknown>>();

function made<T>(creator: StateCreator<T, [], []>): StoreApi<T> {
  const store = createRealStore<T>()(creator);
  stores.add(store as StoreApi<unknown>);
  return store;
}

/** zustand's `createStore`, curried or not, keeping the store for `resetStores`. */
export const createStore = (<T>(creator?: StateCreator<T, [], []>) =>
  creator ? made(creator) : (later: StateCreator<T, [], []>) => made(later)) as typeof createRealStore;

/** zustand's `create` (a hook bound to its store), curried or not, keeping the store for `resetStores`. */
export const create = (<T>(creator?: StateCreator<T, [], []>) => {
  const bind = (later: StateCreator<T, [], []>) => {
    const store = made(later);
    const hook = <U>(selector?: (state: T) => U) => useStore(store, selector ?? ((state: T) => state as unknown as U));
    return Object.assign(hook, store);
  };
  return creator ? bind(creator) : bind;
}) as unknown as typeof import("zustand/react").create;

/** Every store the app made so far, back to the state it was made with (its listeners stay). */
export function resetStores() {
  for (const store of stores) store.setState(store.getInitialState(), true);
}
