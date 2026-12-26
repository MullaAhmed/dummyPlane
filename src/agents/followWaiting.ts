import { followWaitingStore } from "@/app/followWaitingSetting";
import { canvasStore } from "@/canvas/canvasStore";
import { terminalWithKeyboard } from "@/canvas/keyboardFocus";
import { lastKeyTime, lastPressTime, TYPING_MS, userIsWriting } from "@/canvas/typing";
import { goToAgent } from "@/commands/goToRun";
import { paletteStore } from "@/commands/paletteState";
import { pendingUiRequest } from "@/commands/uiRequests";
import { unsentChangedWithin } from "@/nodes/terminal/draft";
import { agentActivityStore } from "@/store/agentActivity";
import { deciderWaitsStore } from "@/store/deciderWaits";
import { projectsStore } from "@/store/projects";
import { currentWaitingAgents } from "./waitingAgents";

/** How often a jump that cannot happen yet looks again: nothing tells it that a menu closed or that the keyboard left a terminal. */
export const RETRY_MS = 500;

/** How long an unsent line in the terminal the user is in keeps them there, from the last time they changed it. */
export const LINE_MS = 60_000;

/**
 * What stands over the canvas while it is open: a dialog, a menu or popover (Radix ones), the radial menu, the floating
 * Settings page. Not the project's Settings tab: a workspace tab, it is left for an agent that asks, as the Notes tab is.
 */
const OPEN_OVERLAY = [
  '[role="dialog"][data-state="open"]',
  '[role="alertdialog"][data-state="open"]',
  '[role="menu"][data-state="open"]',
  '[data-radix-popper-content-wrapper] [data-state="open"]',
  "[data-radial]",
  "[data-settings-page][data-floating]",
  "[data-library-page][data-floating]",
].join(", ");

/** The agents that started waiting and are not yet gone to: the one waiting longest first (the order of `currentWaitingAgents`). */
const pending = new Set<string>();
/** The agent the user was taken to, or is answering: while it waits, nobody else is. */
let followed: string | null = null;
let retry: ReturnType<typeof setTimeout> | undefined;

/** The terminal or fleet that has the keyboard: an xterm's textarea, or a fleet's field. */
function keyboardIn(): string | null {
  return terminalWithKeyboard() ?? document.activeElement?.closest("[data-fleet]")?.getAttribute("data-fleet") ?? null;
}

/** The keyboard is in a chat's message field that holds unsent words, the last key under `LINE_MS` ago: held as a terminal's line is. */
function midMessage(): boolean {
  const active = document.activeElement;
  return active instanceof HTMLTextAreaElement && active.matches("[data-chat-field]") && active.value.trim() !== "" && Date.now() - lastKeyTime() < LINE_MS;
}

/** Something is open over the canvas, or about to be (a panel a command just asked for): the user is busy there. */
function overlayIsOpen(): boolean {
  return paletteStore.getState().open || pendingUiRequest() !== null || document.querySelector(OPEN_OVERLAY) !== null;
}

/** The window has not the focus (the Windows notification covers it), or no project is open: nowhere to take the user. */
function awayFromCanvas(): boolean {
  return !document.hasFocus() || projectsStore.getState().view !== "project";
}

const justPressed = () => Date.now() - lastPressTime() < TYPING_MS;

function reset() {
  clearTimeout(retry);
  retry = undefined;
  pending.clear();
  followed = null;
}

/**
 * Takes the user to the agent that waits longest among those that started waiting, if nothing is in the way:
 * the window is focused, the canvas is not in reading mode, no dialog or menu is open, the keyboard is not in
 * another terminal that waits, no agent taken to is still waiting, and the user has paused writing (no key for
 * 3 s, and no unsent draft in the focused field for 10 s: a field that merely rests focused does not hold it).
 * Only the view goes: the keyboard stays where it is, so words being typed never land in another agent's field.
 * A press holds it for 3 s as a key does: whoever just pressed Allow is still at that card, and what they type next is
 * for it, not for the next agent that asks.
 * An unsent line in the terminal or the chat the user is in holds it longer, until it is sent or left alone for `LINE_MS`;
 * a line left in another terminal does not, nor does one in the very terminal to go to.
 * Otherwise it looks again later, and an agent that stopped waiting meanwhile is dropped.
 */
function follow() {
  clearTimeout(retry);
  retry = undefined;
  if (!followWaitingStore.getState().enabled) return reset();
  // An agent's question only: a Fleet's decision (a plan's go-ahead, Land) waits in its panel as long as the user likes,
  // and the keyboard in that Fleet would otherwise keep every other agent that asks from being gone to.
  const waiting = currentWaitingAgents().filter((agent) => !agent.decision);
  const ids = new Set(waiting.map((agent) => agent.id));
  for (const id of pending) if (!ids.has(id)) pending.delete(id);
  if (followed !== null && !ids.has(followed)) followed = null;
  // The keyboard is in an agent that waits: the user is there, and nobody else is brought over it. If it has just
  // started waiting, it is gone to first: its xterm keeps the keyboard through a pan or a zoom, and the view may be elsewhere.
  const keyboard = keyboardIn();
  const holder = keyboard !== null && ids.has(keyboard) ? keyboard : null;
  if (holder !== null && !pending.has(holder)) followed = holder;
  const next = waiting.find((agent) => (holder === null ? pending.has(agent.id) : agent.id === holder && pending.has(holder)));
  const midLine = keyboard !== null && keyboard !== next?.id && (unsentChangedWithin(keyboard, LINE_MS) || midMessage());
  if (next && (followed === null || next.id === holder) && !awayFromCanvas() && canvasStore.getState().view.mode !== "reading" && !overlayIsOpen() && !userIsWriting() && !justPressed() && !midLine) {
    pending.delete(next.id);
    followed = next.id;
    goToAgent(next, { viewOnly: true });
  }
  // Keys and presses keep the way shut for what is left of their 3 s at least; a draft or a terminal's line is looked at again every RETRY_MS.
  if (pending.size > 0) retry = setTimeout(follow, Math.max(RETRY_MS, Math.max(lastKeyTime(), lastPressTime()) + TYPING_MS - Date.now()));
}

/**
 * Takes the user to an agent that starts waiting (the view moves, the keyboard does not), one at a
 * time, oldest first, never while they write. Installed after the activity snapshot, so a reload does not take
 * the user to the agents already waiting. Off with the "Go to agents that ask" setting. An autonomous agent's wait that
 * the Decider answers is not one to go to (`currentWaitingAgents` leaves it out) until it goes back to the user
 * (`@/store/deciderWaits`): then it starts waiting for them.
 */
export function installFollowWaiting(): () => void {
  reset();
  const unsubscribe = agentActivityStore.subscribe((state, previous) => {
    if (!followWaitingStore.getState().enabled) return;
    for (const [nodeId, { activity, since, kept }] of Object.entries(state.activities)) {
      const before = previous.activities[nodeId];
      // A wait kept after a pick of one part of its dialog (`@/agents/dialogs` keepWaiting) is the same wait: whoever
      // picked is answering it, nobody is taken to it again.
      if (kept) continue;
      // A later wait of an agent is a new one: the question that kept it waiting is the one still on screen.
      if (activity === "waiting" && (before?.activity !== "waiting" || before.since !== since)) pending.add(nodeId);
    }
    if (pending.size > 0 || followed !== null) follow();
  });
  const unsubscribeSetting = followWaitingStore.subscribe(({ enabled }) => {
    if (!enabled) reset();
  });
  const unsubscribeDecider = deciderWaitsStore.subscribe((state, previous) => {
    if (!followWaitingStore.getState().enabled || state.released === previous.released) return;
    for (const [nodeId, since] of Object.entries(state.released)) {
      if (previous.released[nodeId] !== since && agentActivityStore.getState().activities[nodeId]?.since === since) pending.add(nodeId);
    }
    if (pending.size > 0) follow();
  });
  // Back in the window: what waited meanwhile is gone to, if it still waits.
  window.addEventListener("focus", follow);
  return () => {
    unsubscribe();
    unsubscribeSetting();
    unsubscribeDecider();
    window.removeEventListener("focus", follow);
    reset();
  };
}
