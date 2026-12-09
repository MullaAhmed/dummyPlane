import { createStore, useStore } from "zustand";
import { onGeminiUsage, type GeminiUsageEvent } from "@/ipc/usage";

interface GeminiUsageState {
  /** What each conversation of this run has used (its total so far), by its id. Gemini exposes no plan windows. */
  sessions: Record<string, { nodeId: string; total: number; model: string | null; at: number }>;
  apply: (event: GeminiUsageEvent, now: number) => void;
}

/** What Gemini's session files report, kept in memory; nothing here is read from the screen. */
export const geminiUsageStore = createStore<GeminiUsageState>()((set) => ({
  sessions: {},
  apply: (event, now) => set((state) => ({ sessions: { ...state.sessions, [event.sessionId]: { nodeId: event.nodeId, total: event.tokens.total, model: event.model, at: now } } })),
}));

export const useGeminiUsage = <T,>(selector: (state: GeminiUsageState) => T): T => useStore(geminiUsageStore, selector);

/** For the app's whole life: every turn's figures update the usage. */
export async function installGeminiUsage() {
  await onGeminiUsage((event) => geminiUsageStore.getState().apply(event, Date.now()));
}

/** What this run's conversations have used, in tokens. */
export const geminiTokens = (sessions: GeminiUsageState["sessions"]): number => Object.values(sessions).reduce((sum, session) => sum + session.total, 0);
