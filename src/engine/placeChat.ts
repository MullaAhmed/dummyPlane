import { IN_VIEW } from "@/agents/arrivals";
import { defaultLaunchOptions, type LaunchOptions } from "@/agents/launchAgent";
import { nameForNewAgent } from "@/agents/naming";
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
  payload.engine = { threadId: crypto.randomUUID(), model: CHAT_MODEL };
  return payload;
}

/**
 * A new chat of workspace `workspaceId` at `center` (scene coordinates), in the group under it if any, as an agent
 * is placed (`launchAgent`): no preset, and no first question to watch, since no CLI runs for it.
 */
export const addChat = (workspaceId: string, center: Point): Promise<string | null> => placeChatOf(workspaceId, center);

/** The same for a chat the engine has already: its card goes on with that thread, in its folder (`./openThread.ts`). */
export async function placeChatOf(
  workspaceId: string,
  center: Point,
  thread?: { threadId: string; cwd: string; title?: string; model?: string },
): Promise<string | null> {
  const group = groupAt(canvasStore.getState().frames, center);
  const name = await nameForNewAgent(workspaceId, group?.group.pantheon);
  const options = defaultLaunchOptions(workspaceId);
  const payload = newChatPayload(thread ? { ...options, cwd: thread.cwd, title: thread.title ?? "" } : options, name);
  if (thread) payload.engine = { threadId: thread.threadId, model: thread.model ?? CHAT_MODEL, launched: true };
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
