import { anyAgent, everyWaitingAgent } from "@/agents/waitingAgents";
import { PALETTES, themeStore } from "@/app/theme";
import { onWidgetGo, widgetSnapshot } from "@/ipc/widget";
import { debounce } from "@/lib/debounce";
import { openNotification } from "@/notifications/go";
import { reachAgent } from "@/notifications/reachAgent";
import { notificationsStore, planeOf } from "@/notifications/store";
import { agentActivityStore } from "@/store/agentActivity";
import { deciderWaitsStore } from "@/store/deciderWaits";
import { fleetDecisionsStore } from "@/store/fleetDecisions";
import { nodesStore } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspaceProjectsStore } from "@/store/workspaceProjects";
import { screenProjectId, screenWorkspaces } from "@/store/screen";
import { workspacesStore } from "@/store/workspaces";
import { buildWidgetSnapshot, readTarget, type WidgetSnapshot, type WidgetTarget } from "./snapshot";

/** A burst of changes (an agent's state, the notifications, a rename) is one snapshot. */
const PUSH_DELAY_MS = 250;

const warn = (error: unknown) => console.warn("corner widget", error);

/** The snapshot of this moment, from the main window's stores. */
export function currentWidgetSnapshot(): WidgetSnapshot {
  const choice = themeStore.getState().choice;
  return buildWidgetSnapshot({
    waiting: everyWaitingAgent().map((agent) => ({ ...agent, plane: planeOf({ nodeId: agent.id }) })),
    entries: notificationsStore.getState().entries,
    sources: { workspaces: screenWorkspaces(), projectId: screenProjectId(), projects: projectsStore.getState().projects },
    palette: choice,
    scheme: PALETTES[choice].scheme,
  });
}

/**
 * A click in the widget, the main window already back (Rust restored and focused it): a notification opens as a
 * click in the panel does, and is read; a waiting agent is reached on its canvas, its project opened first when it
 * is not on screen (`reachAgent`). One that is gone since leaves the view where it is.
 */
export function goFromWidget(target: WidgetTarget) {
  if (target.kind === "notice") {
    const entry = notificationsStore.getState().entries.find((e) => e.id === target.id);
    if (entry) void openNotification(entry).catch(warn);
    return;
  }
  const agent = anyAgent(target.nodeId);
  if (agent) void reachAgent(agent).catch(warn);
}

/**
 * At boot, in the main window: the widget is handed a new snapshot whenever what it shows changes, and the first one
 * at once; its clicks come back here. Its failures are only logged: the widget is an extra, the window shows the same.
 */
export function installWidgetSync(): () => void {
  let last = "";
  const push = () => {
    const snapshot = currentWidgetSnapshot();
    const text = JSON.stringify(snapshot);
    if (text === last) return;
    last = text;
    void widgetSnapshot(snapshot).catch(warn);
  };
  const pushSoon = debounce(push, PUSH_DELAY_MS);
  const stores = [notificationsStore, agentActivityStore, fleetDecisionsStore, deciderWaitsStore, nodesStore, terminalStatusStore, workspacesStore, projectsStore, workspaceProjectsStore, themeStore];
  const unsubscribes = stores.map((store) => store.subscribe(() => pushSoon()));
  push();
  const listening = onWidgetGo((raw) => {
    const target = readTarget(raw);
    if (target) goFromWidget(target);
  }).catch(warn);
  return () => {
    pushSoon.cancel();
    for (const unsubscribe of unsubscribes) unsubscribe();
    void listening.then((unlisten) => unlisten?.());
  };
}
