/**
 * The picker's change of a chat's mode. A person's alone: no agent's tool leads here (`./chatModePicker.test.ts`).
 *
 * The engine ends the run of a chat whose mode it changes, and refuses while a background command of it runs. So a
 * choice made while a chat works is kept on its card as the next one and sent, runtime and interaction modes together,
 * at the first moment nothing runs or waits its turn. A stricter one counts at once: until then the guard holds the
 * chat's calls to it (`engineHoldChat`). No message is held back, cancelled or sent again.
 *
 * The same for one made while the chat's thread is being launched: the thread may start in the mode before it.
 */
import { engineHoldChat } from "@/ipc/engine";
import type { ChatMode } from "@/nodes/types";
import { nodesStore, sessionOf, updateSession } from "@/store/nodes";
import { modeSettings, stricter, threadModeOf } from "./chatMode";
import { isLaunching, sendModeFirst } from "./chatSession";
import { chatOf, chatStore, sendingOf } from "./chatStore";
import { isStarting } from "./chatFiles";
import { isSettled, type ChatState } from "./reducer";
import { shellStore } from "./roster";
import { threadCommand } from "./threadCommand";
import { readThread } from "./together/asks";
import { betweenLines, lineUnderWay } from "./together/lines";

const engineOf = (nodeId: string) => sessionOf(nodesStore.getState().nodes[nodeId])?.engine;

const atWork = (chat: ChatState) => Object.values(chat.runs).some((run) => !run.held && !isSettled(run.status));

/** A message is on its way: one that waits for the engine to start is not, and goes after the mode picked before it. */
const messageUnderWay = (nodeId: string) => sendingOf(nodeId).sent.some((message) => message.state !== "waiting");

/** A run under way or waiting for leave, or one about to start: a launch, a message on its way, or waiting its turn. */
function isBusy(nodeId: string, threadId: string): boolean {
  if (isLaunching(nodeId) || isStarting(nodeId) || messageUnderWay(nodeId) || lineUnderWay(nodeId)) return true;
  if (chatStore.getState().links[nodeId]?.state === "ready") return atWork(chatOf(nodeId));
  const row = shellStore.getState().shell.rows[threadId];
  // Not in the list yet: nothing says it rests.
  return row === undefined || row.pendingRequest !== null || (row.status !== "idle" && !isSettled(row.status));
}

/** Has the guard hold the chat to its next mode while that one is stricter than its thread's. */
async function hold(nodeId: string) {
  const engine = engineOf(nodeId);
  if (!engine) return;
  // A thread not read yet may be in any mode: held to the next one, which only asks more.
  const now = threadModeOf(nodeId);
  const next = engine.next;
  await engineHoldChat(engine.threadId, next && next !== "auto" && next !== now && (!now || stricter(next, now) === next) ? next : null);
}

/** The thread's record a chat's change was refused at: tried again once it says something new. */
const refused = new Map<string, unknown>();
const sending = new Set<string>();

const isLaunched = (nodeId: string) => engineOf(nodeId)?.launched || chatOf(nodeId).launched;

/** Whether the chat is in the mode picked as its next already: picked while it was launched, and launched in it. */
function isInNext(nodeId: string): boolean {
  const engine = engineOf(nodeId);
  if (!engine?.next || isLaunching(nodeId)) return false;
  return (isLaunched(nodeId) ? threadModeOf(nodeId) : engine.mode) === engine.next;
}

/** Sends the chat's next mode, when it has one and nothing runs. */
async function send(nodeId: string): Promise<void> {
  const engine = engineOf(nodeId);
  const next = engine?.next;
  if (!engine || !next || sending.has(nodeId)) return;
  if (isInNext(nodeId)) {
    updateSession(nodeId, { engine: { ...engine, mode: next, next: undefined } });
    return hold(nodeId);
  }
  if (isBusy(nodeId, engine.threadId)) return;
  const record = shellStore.getState().shell.records[engine.threadId];
  if (refused.has(nodeId) && refused.get(nodeId) === record) return;
  sending.add(nodeId);
  let told = false;
  try {
    // The lines given meanwhile go after: one that started a run between the two would have it ended.
    await betweenLines(nodeId, async () => {
      // Asked of the engine itself: a message it took may not have been told here yet.
      const fresh = await readThread(engine.threadId);
      if (atWork(fresh) || messageUnderWay(nodeId)) return;
      const { runtimeMode, interactionMode } = modeSettings(next);
      await threadCommand(engine.threadId, { type: "thread.runtime-mode.set", runtimeMode });
      await threadCommand(engine.threadId, { type: "thread.interaction-mode.set", interactionMode });
      told = true;
    });
    // Not at rest after all: sent when the chat says something new.
    if (!told) return;
    refused.delete(nodeId);
    const now = engineOf(nodeId);
    // Picked again meanwhile: that choice stays next.
    if (now) updateSession(nodeId, { engine: { ...now, mode: next, next: now.next === next ? undefined : now.next } });
    await hold(nodeId);
  } catch (error) {
    // A background command of the chat still runs, or the engine is out of reach: kept.
    console.warn("the chat's mode is not changed yet", error);
    refused.set(nodeId, record);
  } finally {
    sending.delete(nodeId);
  }
  if (told && engineOf(nodeId)?.next !== next) await send(nodeId);
}

/** The chat's next mode sent, or known to wait: for a message written before the chat could talk, which goes in it. */
async function modeSettled(nodeId: string): Promise<void> {
  await send(nodeId);
  while (sending.has(nodeId)) await new Promise((resolve) => setTimeout(resolve, 50));
}

/** For a picker. False when there is no such chat. `chatModeOf` says the mode in force, `nextChatModeOf` what follows. */
export async function setChatMode(nodeId: string, mode: ChatMode): Promise<boolean> {
  const engine = engineOf(nodeId);
  if (!engine) return false;
  const launched = isLaunched(nodeId);
  // Before its launch it is the node's alone; while it is launched, the thread starts in it or in the one before, and it
  // is its next until the engine said which. The mode in force, picked again, has nothing to send;
  // while its thread is not read yet nobody knows that one, and any choice is kept as its next.
  const next = isLaunching(nodeId) || (launched && mode !== threadModeOf(nodeId)) ? mode : undefined;
  refused.delete(nodeId);
  updateSession(nodeId, { engine: { ...engine, mode: launched ? engine.mode : mode, next } });
  if (!launched && !next && !engine.next) return true;
  try {
    await hold(nodeId);
  } catch (error) {
    // Not held: the card says again what is, unless the choice was sent or another made meanwhile.
    const now = engineOf(nodeId);
    if (now && now.next === next) updateSession(nodeId, { engine: { ...now, next: engine.next } });
    throw error;
  }
  await send(nodeId);
  return true;
}

/** Sends the kept choices as their chats come to rest, and holds them again after a restart of the app. */
export function installModeWatcher(): () => void {
  sendModeFirst(modeSettled);
  const held = new Set<string>();
  const look = () => {
    for (const [nodeId, record] of Object.entries(nodesStore.getState().nodes)) {
      const next = sessionOf(record)?.engine?.next;
      if (!next) continue;
      // The guard's memory is the app's run: told once of what the cards keep.
      if (!held.has(`${nodeId} ${next}`)) {
        held.add(`${nodeId} ${next}`);
        void hold(nodeId).catch((error: unknown) => {
          held.delete(`${nodeId} ${next}`);
          console.warn("the chat is not held to its next mode", error);
        });
      }
      void send(nodeId);
    }
  };
  const stops = [nodesStore.subscribe(look), chatStore.subscribe(look), shellStore.subscribe(look)];
  look();
  return () => {
    for (const stop of stops) stop();
  };
}
