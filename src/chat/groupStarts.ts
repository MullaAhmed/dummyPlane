/**
 * "New chat in group" of the Chat view's list. The engine is not told the group with the launch (the gate takes no such
 * field: t3/gate.json); the page tells the app instead, just before (`startsIn`, t3/groupStart.ts), and the app puts the
 * new chat's card in that group's frame, on the canvas that holds it, on screen or not. From there on the chat's group is
 * its card's (`./chatGroups.ts`), as for any other.
 *
 * A group the person made in the list has no frame: the card stands free, and the thread is put in the group here. A
 * group gone since the press: the chat starts in none.
 *
 * The thread can only join once the engine has it, a moment after its launch: until its group stands in the engine's list,
 * the page's list is not told of the chat (`joiningStore`), so its row never shows outside the group first.
 */
import { createStore } from "zustand";
import { knownNodes } from "@/agents/canvasAgents";
import type { Point } from "@/agents/terminals";
import { framesOf } from "@/canvas/framesOf";
import { isGroup } from "@/canvas/groups";
import { cachedElements, loadScene } from "@/canvas/sceneCache";
import { readEveryProject } from "@/engine/cardsAnywhere";
import type { ChatGroup } from "@/engine/manage/chat";
import { chatChanges } from "@/engine/manage/live";
import { threadOfPayload } from "@/engine/nodes";
import { terminalOf } from "@/store/nodes";
import { everyWorkspace } from "@/store/places";
import { engineGroupOf, GROUP_PREFIX, groupIdOf, groupInList } from "./chatGroups";

/** As the engine's own limits (`ThreadGroup`): what the page says is read, never trusted. */
const GROUP_ID = /^[A-Za-z0-9_-]{1,64}$/;
const THREAD_ID = /^[\w:-]{1,128}$/;
/** The most starts kept that no launch followed. */
const NOTED_MOST = 20;
/** How long the list waits for a launched chat's group: past it, the row shows where it stands. */
const JOINS_WITHIN_MS = 10_000;

const noted = new Map<string, string>();

/** The chats on their way into their group. */
export const joiningStore = createStore<{ threads: ReadonlySet<string> }>()(() => ({ threads: new Set() }));
function setJoining(threadId: string, joins: boolean) {
  const { threads } = joiningStore.getState();
  if (threads.has(threadId) === joins) return;
  const next = new Set(threads);
  if (joins) next.add(threadId);
  else next.delete(threadId);
  joiningStore.setState({ threads: next });
}

/** Keeps which group the page starts a chat in (`{ threadId, group }`). Answers the thread, for the page to go on; null for nothing it can read. */
export function noteGroupStart(said: unknown): string | null {
  const { threadId, group } = (said ?? {}) as { threadId?: unknown; group?: unknown };
  if (typeof threadId !== "string" || !THREAD_ID.test(threadId) || typeof group !== "string" || !GROUP_ID.test(group)) return null;
  noted.delete(threadId);
  noted.set(threadId, group);
  for (const old of noted.keys()) {
    if (noted.size <= NOTED_MOST) break;
    noted.delete(old);
  }
  return threadId;
}

export interface GroupStart {
  /** Where the card goes: null when the group has no frame, or is gone. */
  frame: { workspaceId: string; id: string; center: Point } | null;
  /** The launch is judged: gone on to the engine, or not. */
  end(launched: boolean): void;
}

/** The frame of the engine's group `id`: on a canvas read already, else on one of its chats' canvases, read now. */
async function frameOf(id: string) {
  const on = (workspaceId: string) => {
    const frame = framesOf(workspaceId).find((one) => isGroup(one) && !one.nest && groupIdOf(one.id) === id);
    return frame && { workspaceId, frame };
  };
  await readEveryProject();
  const canvases = everyWorkspace().map((canvas) => canvas.id);
  for (const canvas of canvases) {
    const found = cachedElements(canvas) && on(canvas);
    if (found) return found;
  }
  const chats = chatChanges.view();
  const holding = Object.values(knownNodes()).flatMap((record) => {
    const threadId = threadOfPayload(terminalOf(record));
    return threadId && chats[threadId]?.group?.id === id ? [record.workspaceId] : [];
  });
  for (const canvas of new Set(holding)) {
    if (cachedElements(canvas) || !canvases.includes(canvas)) continue;
    await loadScene(canvas);
    const found = on(canvas);
    if (found) return found;
  }
  return undefined;
}

/** Puts the launched chat in `group` as soon as the engine has it. */
function join(threadId: string, group: ChatGroup) {
  let asked = false;
  let over = () => {};
  const failed = (why: unknown) => {
    console.warn("a new chat was not put in its group", why);
    over();
  };
  const look = () => {
    if (groupInList(threadId)?.id === group.id) return over();
    if (asked || !chatChanges.view()[threadId]) return;
    asked = true;
    chatChanges.change([threadId], { type: "group", group }).then(({ refused }) => (refused[0] ? failed(refused[0].words) : look()), failed);
  };
  const unhear = chatChanges.subscribe(look);
  const late = setTimeout(() => over(), JOINS_WITHIN_MS);
  over = () => {
    unhear();
    clearTimeout(late);
    setJoining(threadId, false);
  };
  look();
}

/** Where thread `threadId`, about to be launched, was asked to start: null when the page named no group. Asked once. */
export async function groupStartOf(threadId: string): Promise<GroupStart | null> {
  const id = noted.get(threadId);
  if (id === undefined) return null;
  noted.delete(threadId);
  const found = id.startsWith(GROUP_PREFIX) ? await frameOf(id) : undefined;
  const group = found ? engineGroupOf(found.frame) : id.startsWith(GROUP_PREFIX) ? null : (Object.values(chatChanges.view()).find((chat) => chat.group?.id === id)?.group ?? null);
  if (group) setJoining(threadId, true);
  return {
    frame: found ? { workspaceId: found.workspaceId, id: found.frame.id, center: { x: found.frame.x + found.frame.width / 2, y: found.frame.y + found.frame.height / 2 } } : null,
    end(launched) {
      if (group && launched) join(threadId, group);
      else setJoining(threadId, false);
    },
  };
}
