import { createStore } from "zustand";

/** How many dialogs of the page's are open, one over another (t3/veil.ts): the app lays as many veils round its frame (`./ChatVeil.tsx`). */
export const chatVeilStore = createStore<{ veils: number }>()(() => ({ veils: 0 }));

/** What the page says of them, read: no more veils than would leave anything to see. */
export const readVeils = (said: unknown): number | null => (typeof said === "number" && Number.isInteger(said) && said >= 0 ? Math.min(said, 4) : null);
