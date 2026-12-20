import { IN_VIEW } from "@/agents/arrivals";
import { defaultLaunchOptions, type LaunchOptions } from "@/agents/launchAgent";
import { nameForNewAgent } from "@/agents/naming";
import { personMayStart } from "@/agents/personStart";
import { viewportCenter } from "@/agents/placement";
import { addTerminal, placeTerminal, type Point } from "@/agents/terminals";
import { canvasStore } from "@/canvas/canvasStore";
import { groupAt } from "@/canvas/groups";
import { messages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { newTerminalPayload } from "@/nodes/terminal/launch";
import type { TerminalPayload } from "@/nodes/types";
import { currentWorkArea } from "@/shell/lane";
import { workspacesStore } from "@/store/workspaces";
import { engineMessages } from "./messages";

/** The model a new chat starts on. */
export const CHAT_MODEL = "claude-sonnet-5-5";

/** The payload of a new chat: a terminal node whose conversation is a thread of the engine, not a CLI session. */
export function newChatPayload(options: LaunchOptions, name: string): TerminalPayload {
  const payload = newTerminalPayload({ ...options, agent: "claude" }, name);
  // The conversation is the engine's thread: no CLI session id for it.
  delete payload.sessionId;
  // A chat the person opens starts in auto, as their terminals do; its picker changes it (`./chatMode.ts`).
  payload.engine = { threadId: crypto.randomUUID(), model: CHAT_MODEL, mode: "auto" };
  return payload;
}

/**
 * A new chat of workspace `workspaceId` at `center` (scene coordinates), in the group under it if any, as an agent
 * is placed (`launchAgent`): no preset, and no first question to watch, since no CLI runs for it. `at`: the folder it
 * works in, a worktree just made for it say, when that is not the workspace's.
 */
export const addChat = (workspaceId: string, center: Point, at?: { cwd: string; title?: string }): Promise<string | null> => placeChatOf(workspaceId, center, at);

/** The same; with a `threadId`, for a chat the engine has already: its card goes on with that thread (`./openThread.ts`). */
export async function placeChatOf(
  workspaceId: string,
  center: Point,
  given?: { cwd: string; title?: string; threadId?: string; model?: string },
): Promise<string | null> {
  // A thread the engine has already is opened, not started.
  if (!given?.threadId && !(await personMayStart(workspaceId, ["claude"], given?.cwd))) return null;
  const group = groupAt(canvasStore.getState().frames, center);
  const name = await nameForNewAgent(workspaceId, group?.group.pantheon);
  const options = defaultLaunchOptions(workspaceId);
  const payload = newChatPayload(given ? { ...options, cwd: given.cwd, title: given.title ?? "" } : options, name);
  if (given?.threadId) payload.engine = { threadId: given.threadId, model: given.model ?? CHAT_MODEL, launched: true };
  const groupId = group?.id ?? null;
  return addTerminal(workspaceId, payload, center, groupId, IN_VIEW, (elements, element) => placeTerminal(elements, element, groupId, [], center));
}

/** "Chat": at `at`, else at the center of the view. */
export function placeChat(at?: Point) {
  const workspaceId = workspacesStore.getState().activeId;
  if (!workspaceId) return;
  const center = at ?? viewportCenter(canvasStore.getState().view, currentWorkArea());
  void addChat(workspaceId, center).catch((error: unknown) => toastError(messages(engineMessages).placeFailed, { error }));
}
