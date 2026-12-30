import { IN_VIEW } from "@/agents/arrivals";
import { projectOfWorkspace } from "@/agentPresets/launch";
import { defaultLaunchOptions, type LaunchOptions } from "@/agents/launchAgent";
import { namesInWorkspace, nameForNewAgent } from "@/agents/naming";
import { personMayStart } from "@/agents/personStart";
import { viewportCenter } from "@/agents/placement";
import { framesOf } from "@/canvas/framesOf";
import { addTerminal, placeTerminal, type Point } from "@/agents/terminals";
import { canvasStore } from "@/canvas/canvasStore";
import { groupAt, isGroup } from "@/canvas/groups";
import { messages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { newTerminalPayload } from "@/nodes/terminal/launch";
import type { TerminalPayload } from "@/nodes/types";
import { currentWorkArea } from "@/shell/lane";
import { screenTabId } from "@/store/screen";
import { goneCardOf, inPlaceOf, persistBack } from "./goneCards";
import { asChat, CHAT_MODEL, startedChat, type Picked } from "./launchChat";
import { warmEngine } from "./link";
import { engineMessages } from "./messages";
import { logStage, now } from "./timing";

export { CHAT_MODEL } from "./launchChat";

/**
 * The payload of a new chat: a terminal node whose conversation is a thread of the engine, not a CLI session. It starts
 * in auto, as the person's terminals do; its picker changes it (`./chatMode.ts`).
 */
export function newChatPayload(options: LaunchOptions, name: string, model: string = CHAT_MODEL): TerminalPayload {
  return asChat(newTerminalPayload({ ...options, agent: "claude" }, name), model);
}

/**
 * A new chat of workspace `workspaceId` at `center` (scene coordinates), in the group under it if any, as an agent
 * is placed (`launchAgent`): its repo's Default preset, and no first question to watch, since no CLI runs for it. `at`: the folder it
 * works in, a worktree just made for it say, when that is not the workspace's.
 */
export const addChat = (workspaceId: string, center: Point, at?: { cwd: string; title?: string }): Promise<string | null> => placeChatOf(workspaceId, center, at);

/**
 * The same; with a `threadId`, for a chat the engine has already: its card goes on with that thread (`./openThread.ts`), as
 * the card it had on this canvas when what it made there still stands, whatever is at `center` (`./goneCards.ts`).
 * With a `groupId`, in that group whatever is at `center`, in its first free place; null, in none. With `starts`, a new
 * chat of the Chat view's, with what was picked for it there: the gate asked the question before it (`./clientGate.ts`).
 */
export async function placeChatOf(
  workspaceId: string,
  center: Point,
  given?: { cwd: string; title?: string; threadId?: string; model?: string; groupId?: string | null; starts?: Picked },
): Promise<string | null> {
  const began = now();
  // The engine starts beside the question: both take seconds, and the card waits for neither once it is placed.
  warmEngine();
  // A thread the engine has already is opened, not started.
  if (!given?.threadId && !given?.starts && !(await personMayStart(workspaceId, ["claude"], given?.cwd))) return null;
  const asked = now();
  const frames = framesOf(workspaceId);
  const gone = given?.threadId ? await goneCardOf(given.threadId, workspaceId) : null;
  const into = gone ? gone.frameId : given?.groupId;
  const named = into !== undefined;
  const group = named ? (frames.filter(isGroup).find((frame) => frame.id === into) ?? null) : groupAt(frames, center);
  const name = gone?.name && !namesInWorkspace(workspaceId).includes(gone.name) ? gone.name : await nameForNewAgent(workspaceId, group?.group.pantheon);
  const options = defaultLaunchOptions(workspaceId);
  const launch = given ? { ...options, cwd: given.cwd, title: given.title ?? "" } : options;
  // A thread the engine has goes on as it is; a new chat starts as the person's agents do (`./launchChat.ts` startedChat).
  const payload = given?.threadId
    ? { ...newChatPayload(launch, name), engine: { threadId: given.threadId, model: given.model ?? CHAT_MODEL, launched: true as const } }
    : await startedChat(newTerminalPayload({ ...launch, agent: "claude" }, name), projectOfWorkspace(workspaceId), given?.starts);
  if (gone) {
    const { title, ...shown } = gone.shown;
    const back = await addTerminal(workspaceId, { ...payload, ...shown, ...(title ? { title } : {}) }, center, null, IN_VIEW, inPlaceOf(gone), gone.nodeId);
    if (back) persistBack(gone);
    return back;
  }
  const groupId = group?.id ?? null;
  const nodeId = await addTerminal(workspaceId, payload, center, groupId, IN_VIEW, (elements, element) => placeTerminal(elements, element, groupId, [], named ? undefined : center));
  if (nodeId) logStage(nodeId, `placed (the question before it ${Math.round(asked - began)} ms)`, began);
  return nodeId;
}

/** "Chat": at `at`, else at the center of the view. */
export function placeChat(at?: Point) {
  const workspaceId = screenTabId();
  if (!workspaceId) return;
  const center = at ?? viewportCenter(canvasStore.getState().view, currentWorkArea());
  void addChat(workspaceId, center).catch((error: unknown) => toastError(messages(engineMessages).placeFailed, { error }));
}
