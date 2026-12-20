import { useEffect, useState } from "react";
import { createStore, useStore } from "zustand";
import { profileNamed } from "@/accounts/store";
import { canRestartNow, restartNow } from "@/canvas/launchRestart";
import { mayRestart } from "@/nodes/terminal/restartByHand";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore, sessionOf } from "@/store/nodes";
import { isRestarting, isRunning, terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import type { PluginCli, Where } from "./ipc";

/*
 * The agents still on the plugins they started with (docs/design/plugins.md): a CLI reads its plugins when it starts, so
 * after a change each running agent it reaches is noted here until it stops, restarts or closes. The page
 * counts them and restarts the idle ones on a click, as the edit panel's "Restart now" does, their conversation resumed.
 * One at work, or with text typed and not sent, is never touched.
 */

const staleStore = createStore<Record<string, PluginCli>>()(() => ({}));

let watching = false;
function forgetStopped() {
  if (watching) return;
  watching = true;
  terminalStatusStore.subscribe(() => {
    const noted = Object.entries(staleStore.getState());
    const kept = noted.filter(([id]) => isRunning(id) && !isRestarting(id));
    if (kept.length !== noted.length) staleStore.setState(Object.fromEntries(kept), true);
  });
}

/**
 * A plugin changed as seen from `where`: every agent of that CLI and account that runs now keeps the old ones. The store
 * holds the nodes of the projects opened before too: a change for the open project alone (`here`) reaches only its own.
 */
export function notePluginChange({ cli, configDir }: Where, here: boolean) {
  const { activities } = agentActivityStore.getState();
  const open = new Set(workspacesStore.getState().workspaces.map((workspace) => workspace.id));
  const running = Object.entries(nodesStore.getState().nodes).filter(([id, node]) => {
    const session = sessionOf(node);
    if (session?.agent !== cli || !isRunning(id) || activities[id]?.left) return false;
    if (cli === "claude" && profileNamed(session.accountId)?.configDir !== configDir) return false;
    return !here || open.has(node.workspaceId);
  });
  if (running.length === 0) return;
  forgetStopped();
  staleStore.setState(Object.fromEntries(running.map(([id]) => [id, cli])));
}

/** How often unsent text, which no store holds, is read again while the page counts. */
const RECHECK_MS = 3000;

/** The agents on `cli` whose plugins changed since they started, and which of them can restart now and lose nothing. */
export function useStaleAgents(cli: PluginCli): { all: string[]; idle: string[] } {
  const stale = useStore(staleStore);
  // What `canRestartNow` reads beside the stores: their changes draw it again, and a slow tick reads the rest.
  useStore(agentActivityStore, (s) => s.activities);
  useStore(terminalStatusStore, (s) => s.statuses);
  const [, tick] = useState(0);
  const all = Object.keys(stale).filter((id) => stale[id] === cli);
  const any = all.length > 0;
  useEffect(() => {
    if (!any) return;
    const timer = setInterval(() => tick((n) => n + 1), RECHECK_MS);
    return () => clearInterval(timer);
  }, [any]);
  return { all, idle: all.filter(canRestartNow) };
}

/**
 * Restarts those of `nodeIds` that can restart this very moment and lose nothing, once the person was asked about what
 * waits in their project's setup: one question for all the agents of a folder, as "Resume all" puts it.
 */
export async function restartIdle(nodeIds: readonly string[]) {
  const may = await mayRestart(nodeIds.filter(canRestartNow));
  for (const id of may) void restartNow(id, { ifIdle: true, asked: true });
}

/** For tests: no agent is noted. */
export const resetStaleAgents = () => staleStore.setState({}, true);
