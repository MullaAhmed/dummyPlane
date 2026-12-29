import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { canvasAgentsStore, knownNodes } from "@/agents/canvasAgents";
import { framesFromScene, groupOf, type SceneFrame } from "@/canvas/groups";
import { cachedElements, onScenesChanged } from "@/canvas/sceneCache";
import { liveNodeIds } from "@/canvas/sceneSync";
import { engineLink } from "@/engine/link";
import { chatChanges } from "@/engine/manage/live";
import type { ChatGroup } from "@/engine/manage/chat";
import { threadOfPayload } from "@/engine/nodes";
import { shellStore } from "@/engine/roster";
import { loadWorkspace } from "@/ipc/db";
import { nodesStore, terminalOf } from "@/store/nodes";

/**
 * A chat's group is its card's: a card in a group on the canvas puts its chat's thread in a group of the same name in
 * the engine, so the engine's list and the Chat view's sidebar show the canvas's groups; a card taken out of its group
 * takes its thread out too. The engine's groups that dummyPlane makes have ids starting `dp-`: a group the person
 * made in the list, on a chat whose card is in no group, is left as it is.
 *
 * Every canvas is read, on screen or not, from its scene as it is kept (`@/canvas/sceneCache`). Of one not opened this
 * run only who stands in which group is read, once, so that what the last run left undone is put right. A card that is on
 * no canvas read yet says nothing: not known is not "in no group". Returns the stop.
 */
export const GROUP_PREFIX = "dp-";
/** The engine's limits on a group (`ThreadGroup`, t3 0.1.16): an id of up to 64 of [A-Za-z0-9_-], a name of up to 80 printable characters. */
const ID_MAX = 64;
const NAME_MAX = 80;
const SETTLE_MS = 300;
/** A scene that never rests (an agent at work on it) is read all the same after this. */
const SETTLE_MOST_MS = 2000;
/** How often a canvas that cannot be read is tried. */
const READS_MOST = 3;

export const groupIdOf = (frameId: string) => `${GROUP_PREFIX}${frameId.replace(/[^a-zA-Z0-9_-]/g, "_")}`.slice(0, ID_MAX);

/** What a group of the canvas with no name is called in the engine. */
const UNNAMED = "Group";

/** The engine group of a canvas group. */
export function engineGroupOf(frame: SceneFrame, unnamed = UNNAMED): ChatGroup {
  // eslint-disable-next-line no-control-regex
  const name = frame.name.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, NAME_MAX).trim();
  return { id: groupIdOf(frame.id), name: name || unnamed };
}

/** The engine group a card in `frames` belongs in: its canvas group's, or none. */
export function groupFor(frames: readonly SceneFrame[], nodeId: string, unnamed: string): ChatGroup | null {
  const frame = groupOf(frames, nodeId);
  return frame && engineGroupOf(frame, unnamed);
}

/** What to send, if anything, for a chat whose thread is in `current` and whose card says `wanted`. */
export function groupChange(current: ChatGroup | null, wanted: ChatGroup | null): ChatGroup | null | undefined {
  if (wanted === null) return current?.id.startsWith(GROUP_PREFIX) ? null : undefined;
  return current?.id === wanted.id && current.name === wanted.name ? undefined : wanted;
}

/** Who stands on a canvas, and in which group. */
interface Standing {
  frames: readonly SceneFrame[];
  nodeIds: ReadonlySet<string>;
}

/** A Decider in a frame is not of the group: left out below, where its node is at hand (of a canvas not opened, none is here). */
const standingOf = (elements: readonly ExcalidrawElement[]): Standing => ({ frames: framesFromScene(elements, () => false), nodeIds: new Set(liveNodeIds(elements)) });

/** What was last sent for a thread. The same is not sent again on the same connection, whether the engine refused it or took it and never showed it. */
interface Sent {
  key: string;
  on: unknown;
  going: boolean;
}

const sameGroup = (a: ChatGroup | null, b: ChatGroup | null) => a?.id === b?.id && a?.name === b?.name;

/** The group the engine's own list says, without what was only asked for. */
export function groupInList(threadId: string): ChatGroup | null {
  const group = shellStore.getState().shell.records[threadId]?.group as Partial<ChatGroup> | null | undefined;
  return typeof group?.id === "string" ? { id: group.id, name: String(group.name ?? "") } : null;
}

export function installChatGroups(unnamed = UNNAMED): () => void {
  let stopped = false;
  const sent = new Map<string, Sent>();
  /** The canvases not opened this run, as they are stored. An edit of one opens it first, and its scene counts from then on. */
  const stored = new Map<string, Standing>();
  const failed = new Map<string, number>();
  let reading = false;
  /** The scenes as last read: Excalidraw changes its elements in place, so each change of a scene forgets them. */
  let read = new Map<string, Standing>();

  const standing = (workspaceId: string): Standing | undefined => {
    const elements = cachedElements(workspaceId);
    if (!elements) return stored.get(workspaceId);
    // Open, it moves on from how it was stored: closed and opened again, it is read afresh.
    stored.delete(workspaceId);
    let known = read.get(workspaceId);
    if (!known) read.set(workspaceId, (known = standingOf(elements)));
    return known;
  };

  /** Reads the canvases never opened, one after another and without keeping them: opened, each would hold its pictures for the rest of the run. */
  async function readStored(workspaceIds: ReadonlySet<string>) {
    if (reading) return;
    reading = true;
    for (const id of workspaceIds) {
      if (stopped) return;
      if (cachedElements(id) || stored.has(id) || (failed.get(id) ?? 0) >= READS_MOST) continue;
      try {
        const { elementsJson } = await loadWorkspace(id);
        stored.set(id, standingOf(elementsJson ? (JSON.parse(elementsJson) as ExcalidrawElement[]) : []));
      } catch (error) {
        failed.set(id, (failed.get(id) ?? 0) + 1);
        console.warn("a canvas could not be read: its chats keep their groups", error);
      }
    }
    reading = false;
    soon();
  }

  const look = () => {
    const { connection } = engineLink;
    // Asked again once it is there.
    if (!connection) return;
    const { isClosed } = nodesStore.getState();
    const chats = chatChanges.view();
    const unread = new Set<string>();
    const seen = new Set<string>();
    for (const [nodeId, record] of Object.entries(knownNodes())) {
      const payload = terminalOf(record);
      const threadId = threadOfPayload(payload);
      const chat = threadId ? chats[threadId] : undefined;
      if (!threadId || !chat || isClosed(nodeId) || seen.has(threadId)) continue;
      const canvas = standing(record.workspaceId);
      if (!canvas) {
        if ((failed.get(record.workspaceId) ?? 0) < READS_MOST) unread.add(record.workspaceId);
        continue;
      }
      // On its way to another canvas, or just made: its card is not there yet.
      if (!canvas.nodeIds.has(nodeId)) continue;
      seen.add(threadId);
      const wanted = payload?.decider ? null : groupFor(canvas.frames, nodeId, unnamed);
      const group = groupChange(chat.group, wanted);
      const last = sent.get(threadId);
      // One at a time: what follows is judged on what the engine then says.
      if (last?.going) continue;
      if (group === undefined) {
        // Arrived: from here on the same change is news again, if something else puts the thread back.
        if (last && sameGroup(groupInList(threadId), chat.group)) sent.delete(threadId);
        continue;
      }
      const key = JSON.stringify([chat.group?.id, chat.group?.name, group?.id, group?.name]);
      if (last?.key === key && last.on === connection) continue;
      const now: Sent = { key, on: connection, going: true };
      sent.set(threadId, now);
      const over = (why?: unknown) => {
        now.going = false;
        if (why !== undefined) console.warn("the chat's thread keeps its group", why);
        soon();
      };
      chatChanges.change([threadId], { type: "group", group }).then(({ refused }) => over(refused[0]?.words), (error: unknown) => over(error));
    }
    if (unread.size > 0) void readStored(unread);
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  let since: number | null = null;
  const run = () => {
    timer = undefined;
    since = null;
    if (!stopped) look();
  };
  /** Something else changed: looked at in a moment. It never puts off a look already due, as with many chats at work the engine's news does not pause. */
  const soon = () => void (timer ??= setTimeout(run, SETTLE_MS));
  /** A scene changed: read once it rests, as a change in several steps (a group taken apart, a card moved) passes through states nobody means. */
  const settled = () => {
    read = new Map();
    since ??= Date.now();
    clearTimeout(timer);
    timer = setTimeout(run, Math.max(0, Math.min(SETTLE_MS, since + SETTLE_MOST_MS - Date.now())));
  };
  soon();
  const off = [
    onScenesChanged(settled),
    nodesStore.subscribe((state, before) => (state.nodes !== before.nodes || state.isClosed !== before.isClosed) && soon()),
    canvasAgentsStore.subscribe(soon),
    chatChanges.subscribe(soon),
    engineLink.onChange(soon),
  ];
  return () => {
    stopped = true;
    clearTimeout(timer);
    for (const stop of off) stop();
  };
}
