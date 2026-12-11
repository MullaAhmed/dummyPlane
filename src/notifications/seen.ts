import { activeTerminalStore } from "@/canvas/activeTerminal";
import { nodeInSight } from "@/canvas/arrive";
import { terminalWithKeyboard } from "@/canvas/keyboardFocus";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { workspacesStore } from "@/store/workspaces";
import { notificationsStore } from "./store";

/**
 * What the user has seen is read, without a click in the panel. Until this, a finish and a board done only became
 * read by a click on their row: the bell counted agents the user had long gone back to, and never came down.
 *
 * - An agent's finish is read when the user enters it: its terminal becomes the active one, the keyboard goes into it
 *   (or into its Fleet), or the window comes back to the front on it (the active terminal that finished while the
 *   user was in another app is still the active one: nothing else would tell).
 * - A bare "Ready" is read when its agent works again: it is no longer what it is, and its next finish replaces the
 *   row. What it reported (Done, Blocked, Failed) is not: a Fleet woken by its mission's end right after it told it
 *   would be read before the user saw it.
 * - A board done is read when the board is in view: when the window comes back to the front, and a moment after its
 *   workspace comes on screen (its canvas is drawn by then). Its workspace on screen is not enough: the board may be
 *   anywhere on the canvas, and "all 27 cards finished" overnight is news until it is looked at.
 *
 * A question keeps its own rule (`@/shell/waitingAlert`): read once its agent no longer waits. Installed at boot,
 * after the panel's history is read. Returns how to stop.
 */
/** How long after a workspace comes on screen its canvas is taken as drawn, in ms. */
export const CANVAS_SETTLE_MS = 800;

export function installSeenNotifications(): () => void {
  const store = notificationsStore.getState;
  const inProject = () => projectsStore.getState().view === "project";

  /** The user is in it: only an agent of the workspace on screen can be. */
  const entered = (nodeId: string | null) => {
    if (!nodeId || !inProject()) return;
    const workspaceId = nodesStore.getState().nodes[nodeId]?.workspaceId;
    if (workspaceId !== undefined && workspaceId !== workspacesStore.getState().activeId) return;
    store().markFinishesRead(nodeId);
  };
  /** The boards done of the workspace on screen that the canvas shows now. */
  const shown = () => {
    const workspaceId = workspacesStore.getState().activeId;
    if (!workspaceId || !inProject()) return;
    for (const entry of store().entries) {
      const { nodeId } = entry.plane;
      if (!entry.read && entry.type === "board" && entry.plane.workspaceId === workspaceId && nodeId && nodeInSight(nodeId)) store().markBoardRead(nodeId);
    }
  };
  // A workspace that comes on screen draws its canvas a moment later: the look waits for it.
  let looking: ReturnType<typeof setTimeout> | undefined;
  const shownSoon = () => {
    clearTimeout(looking);
    looking = setTimeout(shown, CANVAS_SETTLE_MS);
  };

  const unsubscribeActive = activeTerminalStore.subscribe((state, before) => {
    if (state.id !== before.id) entered(state.id);
  });
  // The keyboard in a terminal's xterm, or in a Fleet's field (a Fleet is no terminal).
  const focused = (event: FocusEvent) => entered(terminalWithKeyboard() ?? (event.target as Element | null)?.closest?.("[data-fleet]")?.getAttribute("data-fleet") ?? null);
  document.addEventListener("focusin", focused);
  // Back from another app: the terminal the user left is the one they come back to.
  const back = () => {
    entered(activeTerminalStore.getState().id);
    entered(terminalWithKeyboard());
    shown();
  };
  window.addEventListener("focus", back);

  const unsubscribeActivity = agentActivityStore.subscribe((state, before) => {
    if (state.activities === before.activities) return;
    for (const [nodeId, now] of Object.entries(state.activities)) {
      if (now?.activity === "working" && before.activities[nodeId]?.activity !== "working") store().markFinishesRead(nodeId, true);
    }
  });

  const unsubscribeWorkspaces = workspacesStore.subscribe((state, before) => {
    if (state.activeId !== before.activeId) shownSoon();
  });
  const unsubscribeProjects = projectsStore.subscribe((state, before) => {
    if (state.view !== before.view) shownSoon();
  });

  return () => {
    unsubscribeActive();
    document.removeEventListener("focusin", focused);
    window.removeEventListener("focus", back);
    unsubscribeActivity();
    unsubscribeWorkspaces();
    unsubscribeProjects();
    clearTimeout(looking);
  };
}
