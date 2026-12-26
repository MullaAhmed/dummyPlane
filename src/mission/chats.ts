/**
 * Every agent is a chat (step 6): a mission's Claude agents and its Manager are chats of the engine. What a mission does
 * to its agents, for a chat and for a terminal alike. A mission saved or running before the update keeps its terminal
 * members, and they keep the terminal's path: every caller asks `isChat` of the node, never of the mission.
 */
import { stricter } from "@/engine/chatMode";
import { closeChat, restartChat, stopChat } from "@/engine/chatSession";
import { launchesChat, launchModel, MODE_OF_PERMISSION } from "@/engine/launchChat";
import { isEngineNode } from "@/engine/nodes";
import type { Permission } from "@/ipc/pty";
import { stopTerminal } from "@/nodes/terminal/registry";
import type { ChatMode, EngineChat, TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { isRunning, waitForExit } from "@/store/terminalStatus";

/** Whether node `nodeId` is a chat run by the engine, not a terminal. */
export const isChat = (nodeId: string): boolean => isEngineNode(nodeId);

/** A mission's permission as its chats' mode: none is auto, as the person's chats start. Never full access. */
export const missionMode = (permission: Permission | undefined): ChatMode => (permission ? MODE_OF_PERMISSION[permission] : "auto");

/** The mode a linked chat has of its own, to go on in and to come back to: the stricter one it takes next counts, none asks. */
export const ownMode = ({ mode = "asks", next }: EngineChat): ChatMode => (next ? stricter(mode, next) : mode);

/** Whether a mission's new agent of `payload` opens as a chat: Claude, on its account, as the person's launches. */
export const opensChat = (payload: TerminalPayload): boolean => launchesChat(payload.agent, payload);

/** The model a mission's chat runs on: the one chosen (router, preset, the Fleet's), else that of the person's Claude settings. */
export const chatModel = async (model: string | undefined, cwd: string): Promise<string> => model || (await launchModel(cwd));

/**
 * `payload`, a mission's terminal, made a chat with a thread of its own. Its permission stays: the kit refuses git push
 * under it (`kitShapeOf`), and the mission's end takes it back as from a terminal. So do its role, its Fleet and its
 * extra folders, which the kit's shape reads. Its CLI's session, model and effort go: the thread is the conversation,
 * `engine` what it runs on.
 */
export function asMissionChat(payload: TerminalPayload, model: string, mode: ChatMode): TerminalPayload {
  const chat: TerminalPayload = { ...payload };
  const effort = payload.effort;
  delete chat.sessionId;
  delete chat.model;
  delete chat.effort;
  delete chat.remoteControl;
  delete chat.ollama;
  chat.engine = { threadId: crypto.randomUUID(), model, mode, ...(effort ? { effort } : {}) };
  return chat;
}

/** Stops an agent of the mission: a chat's thread is let go (its agent ended by the engine), a terminal's process killed. */
export function stopAgent(nodeId: string): void {
  if (isChat(nodeId)) closeChat(nodeId);
  else stopTerminal(nodeId);
}

/** Ends a chat's agent and waits for the engine to have it: its run stopped, then its session detached (its process gone with it). */
async function endChat(nodeId: string): Promise<void> {
  await stopChat(nodeId, "app").catch(() => undefined);
  await restartChat(nodeId).catch(() => false);
}

/**
 * Stops agents `ids` and waits for them, before what needs their folder free (a worktree removed): a terminal's process
 * exits (bounded by `timeoutMs`), a chat's agent is ended in the engine. Their nodes stay: the caller removes them.
 */
export async function endAgents(ids: readonly string[], timeoutMs?: number): Promise<void> {
  const chats = ids.filter(isChat);
  const terminals = ids.filter((id) => !chats.includes(id));
  for (const id of terminals) stopTerminal(id);
  await Promise.all([...terminals.map((id) => waitForExit(id, timeoutMs)), ...chats.map(endChat)]);
}

/**
 * Ends agents `ids` that a parent closes, and answers those that did not end: a terminal whose process still runs. A chat
 * reads "running" while its link is up and has no process of its own: waiting for one's exit refused every close.
 */
export async function endToClose(ids: readonly string[]): Promise<string[]> {
  // Their stop is no crash to tell of.
  for (const id of ids) if (!isChat(id) && isRunning(id)) nodesStore.getState().update(id, { stoppedFinished: true });
  await endAgents(ids);
  return ids.filter((id) => !isChat(id) && isRunning(id));
}
