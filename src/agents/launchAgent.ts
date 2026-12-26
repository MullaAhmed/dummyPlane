import { projectOfWorkspace, withDefaultPreset } from "@/agentPresets/launch";
import { accountsKnown, asLaunchedChat, launchAccount, launchesChat } from "@/engine/launchChat";
import { framesOf } from "@/canvas/framesOf";
import { groupAt } from "@/canvas/groups";
import type { AgentId, OllamaLaunch, ShellKind } from "@/ipc/pty";
import { newTerminalPayload } from "@/nodes/terminal/launch";
import { workspaceFolder } from "@/store/workspaceFolder";
import { screenTabId } from "@/store/screen";
import { agentsStore } from "./agentsStore";
import { noteLaunched } from "./defaultAgent";
import { watchFirstQuestion } from "./firstQuestion";
import { setManager } from "./manager";
import { nameForNewAgent } from "./naming";
import { IN_VIEW, type Arrival } from "./arrivals";
import { personMayStart } from "./personStart";
import type { FromBrowser } from "./startQuestion";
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
  /** A Claude agent that must be a terminal, not a chat (`@/engine/launchChat`): a sign-in, Remote Control asked for. */
  asTerminal?: true;
  /** Claude with Remote Control on, chosen in the launch options: a terminal, since a chat has none (the user's decision 5). */
  remoteControl?: true;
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
  const workspaceId = screenTabId();
  return workspaceId ? launchAgentOn(workspaceId, agent, options, center, { presetId }) : null;
}

/**
 * The same on canvas `workspaceId`, on screen or not, once it was read. `alone`: in no group, whatever stands at
 * `center`; `arrival`: how it comes there, when the person who starts it is not the one who looks at that screen; `from`:
 * the browser they start it from.
 */
export async function launchAgentOn(
  workspaceId: string,
  agent: AgentId,
  options: LaunchOptions,
  center: Point,
  { presetId, alone = false, arrival = IN_VIEW, from }: { presetId?: string; alone?: boolean; arrival?: Arrival; from?: FromBrowser } = {},
): Promise<string | null> {
  if (!(await personMayStart(workspaceId, [agent], options.cwd, { from }))) return null;
  const group = alone ? null : groupAt(framesOf(workspaceId), center);
  // An install (a one-shot command) is a task, not an agent: it is named for what it does and takes no pantheon name,
  // which the next agent keeps.
  const name = options.oneShot && options.title.trim() ? options.title.trim() : await nameForNewAgent(workspaceId, group?.group.pantheon);
  const terminal = await withDefaultPreset(newTerminalPayload({ ...options, agent }, name), projectOfWorkspace(workspaceId), presetId);
  // It starts with Remote Control on (`@/agents/remoteControl`), in a terminal.
  if (agent === "claude" && options.remoteControl) terminal.remoteControl = true;
  // Every Claude agent is a chat of the engine, but the terminals that stay (`@/engine/launchChat`).
  if (agent === "claude") await accountsKnown();
  const chat = launchesChat(agent, options);
  // A chat keeps the account it starts on, as a terminal's first launch notes it: its kit runs in that account's folder.
  const account = chat ? launchAccount(terminal.accountId) : undefined;
  const payload = chat ? await asLaunchedChat(account ? { ...terminal, accountId: account } : terminal) : terminal;
  // In a group, the free cell nearest `center`: where the user right-clicked or placed it, else the middle of the view.
  const groupId = group?.id ?? null;
  const nodeId = await addTerminal(workspaceId, payload, center, groupId, arrival, (elements, element) => placeTerminal(elements, element, groupId, [], center));
  // A launch of the person's here: it becomes the Default agent while no CLI is fixed (an install's one-shot terminal is Custom).
  if (nodeId && !options.oneShot && !from) noteLaunched(agent);
  if (nodeId && options.manager) setManager(nodeId, true);
  // Its first question (trust this folder?) is the user's, and waits as any question does. A chat runs no CLI screen.
  if (nodeId && !chat) watchFirstQuestion(nodeId, agent);
  return nodeId;
}
