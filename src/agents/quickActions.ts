import { toastError } from "@/lib/errorToast";
import { canvasStore } from "@/canvas/canvasStore";
import { messages } from "@/i18n";
import type { AgentId } from "@/ipc/pty";
import { workspacesStore } from "@/store/workspaces";
import { loadedAgents } from "./agentsStore";
import { arriveLaunched } from "./arrivals";
import { defaultAgent } from "./catalog";
import { defaultLaunchOptions, launchAgent, type LaunchOptions } from "./launchAgent";
import { launchFolderStore, pickFolder } from "./launchFolder";
import { managerAgent } from "./manager";
import { agentsMessages } from "./messages";
import { addFleet } from "@/fleet/fleets";
import { currentWorkArea } from "@/shell/lane";
import { viewportCenter } from "./placement";
import type { Point } from "./terminals";

const reportLaunchError = (error: unknown) => toastError(messages(agentsMessages).launchFailed, { error, next: messages(agentsMessages).launchNext });

/**
 * An agent at `at`, else at the center of the view, in the group under it if any. It starts in the active workspace's folder, unless `options` says otherwise.
 * The user asked for it (the ring, the palette, the Agents panel): it takes the keyboard.
 */
export function launchAt(agent: AgentId, at?: Point, options: LaunchOptions = defaultLaunchOptions()) {
  const center = at ?? viewportCenter(canvasStore.getState().view, currentWorkArea());
  void launchAgent(agent, options, center).then(arriveLaunched).catch(reportLaunchError);
}

/** "New console": the default agent. */
export async function newConsole(at?: Point) {
  launchAt(defaultAgent(await loadedAgents()), at);
}

/** "Launch a Manager": the Default agent with its Manager switch on (`./manager.ts`). */
export async function newManager(at?: Point) {
  const agent = managerAgent(await loadedAgents());
  if (agent) launchAt(agent, at, { ...defaultLaunchOptions(), manager: true });
}

/**
 * "New terminal in folder…": asks for a folder, then starts the default agent there. A one-off: the
 * folder is offered again among the recent ones, but the next launches stay where they were.
 */
export async function newTerminalInFolder(at?: Point) {
  const from = defaultLaunchOptions().cwd;
  const folder = await pickFolder(from);
  if (!folder) return;
  launchFolderStore.getState().remember(folder);
  launchAt(defaultAgent(await loadedAgents()), at, { ...defaultLaunchOptions(), cwd: folder });
}

/** "Fleet": at `at`, else at the center of the view, like a launch. `fleetTypeId`: the fleet type picked, none for Generic. */
export function placeFleet(at?: Point, fleetTypeId?: string) {
  const workspaceId = workspacesStore.getState().activeId;
  if (!workspaceId) return;
  void addFleet(workspaceId, at ?? viewportCenter(canvasStore.getState().view, currentWorkArea()), fleetTypeId).catch(reportLaunchError);
}

/**
 * "Sign in" of a Claude profile: a visible Claude terminal started with that
 * profile, where the user logs in. False when there is no canvas to place it on: no project, or the code workspace.
 */
export async function launchLogin(accountId: string): Promise<boolean> {
  if (!workspacesStore.getState().activeId) return false;
  const center = viewportCenter(canvasStore.getState().view, currentWorkArea());
  // A sign-in is typed into Claude's own screen: a terminal, never a chat.
  return (await launchAgent("claude", { ...defaultLaunchOptions(), accountId, asTerminal: true }, center)) !== null;
}
