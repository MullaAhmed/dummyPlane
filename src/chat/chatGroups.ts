import { canvasStore } from "@/canvas/canvasStore";
import { groupOf, type SceneFrame } from "@/canvas/groups";
import { chatChanges } from "@/engine/manage/live";
import type { ChatGroup } from "@/engine/manage/chat";
import { nodesStore, terminalOf } from "@/store/nodes";

/**
 * A chat's group is its card's: a card in a group on the canvas puts its chat's thread in a group of the same name in
 * the engine, so the engine's list and the Chat view's sidebar show the canvas's groups; a card taken out of its group
 * takes its thread out too. The engine's groups that dummyPlane makes have ids starting `dp-`: a group the person
 * made in the list, on a chat whose card is in no group, is left as it is. Only the canvas on screen is read (its
 * frames are known), once it has settled. Returns the stop.
 */
export const GROUP_PREFIX = "dp-";
/** The engine's limits on a group (`ThreadGroup`, t3 0.1.16): an id of up to 64 of [A-Za-z0-9_-], a name of up to 80 printable characters. */
const ID_MAX = 64;
const NAME_MAX = 80;
const SETTLE_MS = 300;

export const groupIdOf = (frameId: string) => `${GROUP_PREFIX}${frameId.replace(/[^a-zA-Z0-9_-]/g, "_")}`.slice(0, ID_MAX);

/** The engine group a card in `frames` belongs in: its canvas group's, or none. */
export function groupFor(frames: readonly SceneFrame[], nodeId: string, unnamed: string): ChatGroup | null {
  const frame = groupOf(frames, nodeId);
  if (!frame) return null;
  // eslint-disable-next-line no-control-regex
  const name = frame.name.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, NAME_MAX).trim();
  return { id: groupIdOf(frame.id), name: name || unnamed };
}

/** What to send, if anything, for a chat whose thread is in `current` and whose card says `wanted`. */
export function groupChange(current: ChatGroup | null, wanted: ChatGroup | null): ChatGroup | null | undefined {
  if (wanted === null) return current?.id.startsWith(GROUP_PREFIX) ? null : undefined;
  return current?.id === wanted.id && current.name === wanted.name ? undefined : wanted;
}

export function installChatGroups(unnamed = "Group"): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  // What was last sent for each thread: one the engine refused is not sent again until its card's group changes.
  const sent = new Map<string, string>();
  const look = () => {
    const { api, frames, nodeIds } = canvasStore.getState();
    if (!api) return;
    const { nodes } = nodesStore.getState();
    const chats = chatChanges.view();
    for (const nodeId of nodeIds) {
      const threadId = terminalOf(nodes[nodeId])?.engine?.threadId;
      const chat = threadId ? chats[threadId] : undefined;
      if (!threadId || !chat) continue;
      const group = groupChange(chat.group, groupFor(frames, nodeId, unnamed));
      if (group === undefined) continue;
      const key = group ? `${group.id}\u0000${group.name}` : "";
      if (sent.get(threadId) === key) continue;
      sent.set(threadId, key);
      chatChanges.change([threadId], { type: "group", group }).then(
        ({ refused }) => refused.length > 0 && console.warn("the chat's thread keeps its group", refused[0].words),
        (error: unknown) => console.warn("the chat's thread keeps its group", error),
      );
    }
  };
  // A canvas being switched or loaded has its frames and its nodes for a moment apart: only a settled scene is read.
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(look, SETTLE_MS);
  };
  later();
  const off = [canvasStore.subscribe((state, before) => (state.frames !== before.frames || state.nodeIds !== before.nodeIds) && later()), chatChanges.subscribe(later)];
  return () => {
    clearTimeout(timer);
    for (const stop of off) stop();
  };
}
