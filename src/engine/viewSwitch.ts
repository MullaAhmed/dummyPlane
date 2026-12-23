/**
 * Where a switch of an agent's views stands (`./continueAsTerminal.ts`, `./continueAsChat.ts`), for its card and its
 * Chat | Terminal switch to show from the press on: the hand-over waits for a process to end (its chat's own agent: up to
 * 10 s, 7.3 s measured with work in the background, probe P2) and nothing on screen changed meanwhile, so a switch
 * looked frozen (the user, 2026-12-23: "terminal switch takes too long"). Once the node has turned, its new view says the
 * rest itself: a terminal's start card (`@/nodes/terminal/BootCard`), a chat's link state.
 */
import { createStore, useStore } from "zustand";

/**
 * How often a switch reads again whether a process still holds the session: it goes on this soon after that process
 * ended. It was 250 ms, a quarter second lost at every switch (the chat's agent ended 10 to 40 ms after its stop on the
 * rig, 2026-12-23); a read takes about 10 ms, off the window's thread (`claude_session_live`).
 */
export const RECORD_POLL_MS = 25;

/** Which view it goes to, and what it waits for: its chat's agent to stop, or its terminal to end. */
export interface Switching {
  to: "terminal" | "chat";
}

interface ViewSwitchState {
  switching: Record<string, Switching>;
}

export const viewSwitchStore = createStore<ViewSwitchState>()(() => ({ switching: {} }));

/** Node `nodeId` switches to `to`'s view from now on; undefined: it no longer does. */
export function markSwitching(nodeId: string, to: Switching["to"] | undefined) {
  viewSwitchStore.setState((s) => {
    const switching = { ...s.switching };
    if (to) switching[nodeId] = { to };
    else delete switching[nodeId];
    return { switching };
  });
}

/** Where node `nodeId`'s switch stands; undefined when none is under way. */
export const switchingOf = (nodeId: string): Switching | undefined => viewSwitchStore.getState().switching[nodeId];

export const useSwitching = (nodeId: string): Switching | undefined => useStore(viewSwitchStore, (s) => s.switching[nodeId]);
