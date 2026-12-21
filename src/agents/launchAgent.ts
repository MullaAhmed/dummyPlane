import { projectOfWorkspace, withDefaultPreset } from "@/agentPresets/launch";
import { canvasStore } from "@/canvas/canvasStore";
import { groupAt } from "@/canvas/groups";
import type { AgentId, OllamaLaunch, ShellKind } from "@/ipc/pty";
import { newTerminalPayload } from "@/nodes/terminal/launch";
import { workspaceFolder } from "@/store/workspaceFolder";
import { workspacesStore } from "@/store/workspaces";
import { agentsStore } from "./agentsStore";
import { noteLaunched } from "./defaultAgent";
import { watchFirstQuestion } from "./firstQuestion";
import { setManager } from "./manager";
import { nameForNewAgent } from "./naming";
import { IN_VIEW } from "./arrivals";
import { personMayStart } from "./personStart";
import { addTerminal, placeTerminal, type Point } from "./terminals";

/** What the "Options" of the agent menu set for the next launches. */
export interface LaunchOptions {
  cwd: string;
  shell: ShellKind;
  title: string;
  command: string;
  ollama?: OllamaLaunch;
  oneShot?: boolean;
  accountId?: string;
  /** This one launch is a Manager: its switch is on from the start (`./manager.ts`). */
  manager?: true;
}

/**
 * Agents start in the folder of the workspace (`workspaceId`, else the active one): the one it
 * picked, else the project's, in the first available shell. Terminals, Fleet
 * sessions, installs and sign-in all start here.
 */
export function defaultLaunchOptions(workspaceId?: string | null): LaunchOptions {
  return { cwd: workspaceFolder(workspaceId), shell: agentsStore.getState().shells[0] ?? "default", title: "", command: "" };
}

/**
 * Creates and starts an agent of the active workspace at `center` (scene
 * coordinates). Inside a group it takes the group's free cell nearest `center` and a name
 * from the group's pantheon. A Claude agent starts from `presetId`, an agent preset of the project the user chose
 * (the Presets panel), else from the project's Default preset, if it has one. Null when there is nowhere to place it, or
 * the person gave it up.
 */
export async function launchAgent(agent: AgentId, options: LaunchOptions, center: Point, presetId?: string): Promise<string | null> {
  const workspaceId = workspacesStore.getState().activeId;
  if (!workspaceId || !(await personMayStart(workspaceId, [agent], options.cwd))) return null;
  const group = groupAt(canvasStore.getState().frames, center);
  // An install (a one-shot command) is a task, not an agent: it is named for what it does and takes no pantheon name,
  // which the next agent keeps.
  const name = options.oneShot && options.title.trim() ? options.title.trim() : await nameForNewAgent(workspaceId, group?.group.pantheon);
  const payload = await withDefaultPreset(newTerminalPayload({ ...options, agent }, name), projectOfWorkspace(workspaceId), presetId);
  // In a group, the free cell nearest `center`: where the user right-clicked or placed it, else the middle of the view.
  const groupId = group?.id ?? null;
  const nodeId = await addTerminal(workspaceId, payload, center, groupId, IN_VIEW, (elements, element) => placeTerminal(elements, element, groupId, [], center));
  // A launch of the person's: it becomes the Default agent while no CLI is fixed (an install's one-shot terminal is Custom).
  if (nodeId && !options.oneShot) noteLaunched(agent);
  if (nodeId && options.manager) setManager(nodeId, true);
  // Its first question (trust this folder?) is the user's, and waits as any question does.
  if (nodeId) watchFirstQuestion(nodeId, agent);
  return nodeId;
}
