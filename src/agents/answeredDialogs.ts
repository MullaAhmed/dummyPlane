import { agentAnswered } from "@/ipc/activity";
import { freshText } from "@/nodes/terminal/registry";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore, sessionOf } from "@/store/nodes";
import { isRunning } from "@/store/terminalStatus";
import { dialogOf } from "./dialogScreen";

/*
 * A wait can end with no key typed: its dialog is clicked with the mouse (Claude Code's full-screen view takes clicks),
 * answered from a phone (Remote Control), or refused by Claude Code itself (an unattended request). No hook says so, so
 * the screen does: a dialog seen there during the wait, then gone, was answered. A wait whose dialog was never read
 * there is left as it is.
 */

export const LOOK_MS = 500;
/** How long the dialog must stay gone: a redraw in progress can hide it for a moment. */
export const GONE_MS = 900;

/** The waits whose dialog was seen, by agent. */
const seen = new Map<string, { since: number; goneAt?: number }>();

export function lookAtAnswered(now = Date.now()) {
  const { activities, under } = agentActivityStore.getState();
  for (const nodeId of seen.keys()) {
    if (activities[nodeId]?.activity !== "waiting" || nodeId in under) seen.delete(nodeId);
  }
  for (const [nodeId, { activity, since }] of Object.entries(activities)) {
    // One held by a dialog of dummyPlane's own reading is let go by whoever holds it (`./dialogs`).
    if (activity !== "waiting" || nodeId in under || !isRunning(nodeId)) continue;
    const screen = freshText(nodeId, 50);
    if (dialogOf(screen, sessionOf(nodesStore.getState().nodes[nodeId])?.agent) !== null) {
      seen.set(nodeId, { since });
      continue;
    }
    const known = seen.get(nodeId);
    if (known?.since !== since || !screen.trim()) continue;
    known.goneAt ??= now;
    if (now - known.goneAt < GONE_MS) continue;
    seen.delete(nodeId);
    void agentAnswered(nodeId).catch((error: unknown) => console.warn(`answered dialog not recorded: ${String(error)}`));
  }
}

/** Looks as a wait begins, so a quick answer finds its dialog already seen, then every `LOOK_MS`. */
export function installAnsweredDialogs(): () => void {
  const off = agentActivityStore.subscribe((s, previous) => {
    if (s.activities !== previous.activities) lookAtAnswered();
  });
  const timer = setInterval(() => lookAtAnswered(), LOOK_MS);
  return () => {
    off();
    clearInterval(timer);
  };
}
