/**
 * A chat goes on with another conversation, in place (the user, 2026-12-29): what `/resume`, `/clear` or `/branch` did in
 * its terminal view, and `/resume` and `/clear` typed in the chat. The same node, so its name, wires, boards, sub-agents,
 * group and mode stay; its thread is the conversation's own (the one the engine has, else its session's import), gated as
 * every carried one (`./sessions.ts`), never above the chat's mode; an empty conversation is a thread not yet launched.
 * The conversation it was on is kept: its thread is archived, "Open a conversation" finds it, and the chat says so in one
 * line that leads to it (`EngineChat.earlier`). Never two on one session: one a card or a running `claude` holds is refused.
 */
import { isLaunching, markLaunching } from "@/agents/spawnFamily";
import { retitled } from "@/agents/workLine";
import { messages } from "@/i18n";
import { claudeSessionInfo, claudeSessionLive, claudeSessionTurns } from "@/ipc/claudeSessions";
import { markCarrying } from "@/nodes/terminal/carrying";
import type { EngineChat, TerminalPayload, TerminalVisit } from "@/nodes/types";
import { nodesStore, terminalOf } from "@/store/nodes";
import { readThreadSession } from "./threadSession";
import { chatChoices, kitShapeOf } from "./together/choices";
import { modeSettings } from "./chatMode";
import { leaveChat, openChat } from "./chatSession";
import { chatOf, sendingOf } from "./chatStore";
import { messageOf, type EngineConnection } from "./connection";
import { chatBlocker, stopAgent, whyNotTerminal } from "./continueAsTerminal";
import { accountsKnown } from "./launchChat";
import { beganWith, chatOfSession, closedTerminalOf, terminalOfSession, threadsOf } from "./conversations";
import { heldImport, markGating } from "./imports";
import { engineMessages } from "./messages";
import { nodeOfThread } from "./nodes";
import { closedCardOf } from "./openThread";
import { connected, forget, gateThread, holdBack, importSession, isImportOf, NotImported, setThreadRuntime, unarchive } from "./sessions";

const t = () => messages(engineMessages).carry;

/** A conversation to go on with: a Claude session (one with no transcript is an empty one), or a thread of the engine. */
export type NextConversation = { session: string } | { thread: string };

/** A switch refused, its words the person's already; `card`: the card that holds the conversation, to be shown. */
export class Held extends Error {
  constructor(
    why: string,
    readonly card?: string,
  ) {
    super(why);
  }
}

/** What the node becomes on the other conversation, with what is done once it has, or undone when it has not. */
export interface Turned {
  payload: Partial<TerminalPayload> & Pick<TerminalPayload, "cwd"> & { engine: EngineChat };
  /** What was said in the terminal that the thread's own records lack, when it had any. */
  visit?: TerminalVisit;
  /** The node is its chat now. */
  done(): Promise<void>;
  /** It is not: what was brought in is put back out of the way. */
  undo(): Promise<void>;
}

/** Refuses a session a card or a terminal holds. Nothing is stopped or changed for this. */
export function refuseHeld(nodeId: string, sessionId: string): void {
  const terminal = terminalOfSession(sessionId, nodeId);
  if (terminal) throw new Held(t().why.shownBy(nameOf(terminal)), terminal);
  const shut = closedTerminalOf(sessionId);
  if (shut) throw new Held(t().why.onClosedCanvas(shut.agent.name, shut.canvas.name));
}

const nameOf = (nodeId: string) => terminalOf(nodesStore.getState().nodes[nodeId])?.name ?? "";

/** A thread another card has, or one of a closed canvas: refused. */
function refuseHeldThread(nodeId: string, threadId: string): void {
  const card = nodeOfThread(threadId);
  if (card && card !== nodeId) throw new Held(t().why.shownBy(nameOf(card)), card);
  const shut = closedCardOf(threadId);
  if (shut) throw new Held(t().why.onClosedCanvas(shut.agent.name, shut.canvas.name));
}

/**
 * Brings conversation `next` ready for node `nodeId` (its chat `from`, in folder `cwd`), changing nothing of the node.
 * The session must be free: its own terminal is stopped already.
 */
export async function turnTo(connection: EngineConnection, nodeId: string, payload: TerminalPayload, from: EngineChat, next: NextConversation): Promise<Turned> {
  const { threadId: _thread, sessionId: _session, instance: _instance, launched: _launched, asideAt: _went, next: _mode, earlier: _earlier, visits: _visits, left: _left, ...kept } = from;
  const mode = from.mode ?? "asks";
  const earlier = from.launched ? { earlier: { threadId: from.threadId, at: Date.now() } } : {};
  // A visit's row is its conversation's, not the card's: put by while the card is on another.
  const left = { ...from.left, ...(from.visits?.length ? { [from.threadId]: from.visits } : {}) };
  const arriving = (thread: string): Pick<EngineChat, "visits" | "left"> => {
    const { [thread]: visits, ...others } = left;
    return { ...(visits ? { visits } : {}), ...(Object.keys(others).length > 0 ? { left: others } : {}) };
  };
  const threads = await threadsOf(connection);
  const { rows, folderOf } = threads;
  let threadId = "thread" in next ? next.thread : undefined;
  let sessionId = "session" in next ? next.session : undefined;
  let cwd = payload.cwd;
  /** The new conversation's first message, when its transcript was read. */
  let first: string | undefined;
  if (sessionId) {
    refuseHeld(nodeId, sessionId);
    if (await claudeSessionLive(sessionId).catch(() => true)) throw new Held(t().why.live);
    const session = await claudeSessionInfo(sessionId);
    // Nothing said in it yet (`/clear`): an empty conversation, launched by its first message.
    if (!session || (!session.first && (await nothingSaid(sessionId)))) {
      return {
        payload: { ...retitled(payload, undefined), cwd, engine: { ...kept, ...arriving(""), threadId: crypto.randomUUID(), mode, ...earlier } },
        done: () => putAway(connection, from),
        undo: async () => undefined,
      };
    }
    cwd = session.cwd || cwd;
    first = session.first;
    // The engine's thread of this conversation, should it have one: its own chat's, or an import gated before.
    threadId =
      Object.entries(rows).find(([id, { record }]) => isImportOf(id, sessionId!) && !heldImport(id, record))?.[0] ??
      (await chatOfSession(connection, threads, sessionId, session.cwd));
  }
  if (threadId) {
    refuseHeldThread(nodeId, threadId);
    const row = rows[threadId];
    if (!row) throw new Held(t().why.gone);
    if (heldImport(threadId, row.record)) {
      // An import nobody gated: brought in as its session is.
      sessionId = threadId.slice(threadId.lastIndexOf(":") + 1);
      threadId = undefined;
    } else {
      cwd = folderOf(row.record) ?? cwd;
      // Picked as a chat, it names no session: its title is made of how it began all the same.
      first ??= await beganWith(connection, threadId);
    }
  }
  const known = threadId !== undefined;
  let brought: string[] = [];
  let ours = threadId;
  let archived = known && rows[threadId!].archived;
  if (!ours) {
    const imported = await importSession(connection, sessionId!, cwd, (id) => nodeOfThread(id) !== undefined || closedCardOf(id) !== null);
    brought = imported.others;
    ours = imported.threadId;
    archived = imported.archived;
    if (!ours) {
      await holdBack(connection, brought);
      throw new NotImported();
    }
    refuseHeldThread(nodeId, ours);
    brought = [...brought, ours];
  }
  const thread = ours;
  markGating(thread, true);
  const clean = async (keep: boolean) => {
    // What the import brought besides stays out of every list; our own, gated and not placed, is deleted.
    await holdBack(connection, brought.filter((id) => id !== thread));
    if (!keep && !known) await forget(connection, [thread]);
    markGating(thread, false);
  };
  try {
    const instance = await gateThread(connection, thread, {
      kitNode: nodeId,
      shape: kitShapeOf(nodeId, payload),
      cwd,
      mode,
      model: kept.model,
      effort: kept.effort,
      switches: kept,
      choices: await chatChoices(nodeId, payload),
      title: payload.name,
    });
    if (archived) await unarchive(connection, thread);
    if (sessionId && (await claudeSessionLive(sessionId).catch(() => true))) throw new Held(t().why.live);
    // The engine's records of a thread it had end where it last ran it: what was said in the terminal since is its visit.
    const since = known && sessionId ? rows[thread].record.updatedAt : undefined;
    const turns = typeof since === "string" ? await claudeSessionTurns(sessionId!, since).catch(() => null) : null;
    refuseHeldThread(nodeId, thread);
    return {
      payload: { ...retitled(payload, first), cwd, engine: { ...kept, ...arriving(thread), threadId: thread, mode, instance, launched: true, ...(sessionId ? { sessionId } : {}), ...earlier } },
      ...(turns && turns.turns > 0 ? { visit: { from: turns.from ?? String(since), to: turns.to ?? String(since), turns: turns.turns, text: turns.text } } : {}),
      done: async () => {
        await clean(true);
        await putAway(connection, from);
      },
      undo: () => clean(false),
    };
  } catch (error) {
    await clean(false);
    throw error;
  }
}

/**
 * No words of anyone's in session `sessionId`: `/clear` writes its transcript at once, holding the command alone, which
 * the engine's import does not take. One that cannot be read is not said to be empty.
 */
async function nothingSaid(sessionId: string): Promise<boolean> {
  const all = await claudeSessionTurns(sessionId, "").catch(() => null);
  return all !== null && all.turns === 0 && !all.text;
}

/** The conversation the chat leaves: asking as it did, and archived, out of the list until it is opened again. */
async function putAway(connection: EngineConnection, from: EngineChat): Promise<void> {
  if (!from.launched) return;
  try {
    await setThreadRuntime(connection, from.threadId, modeSettings(from.mode ?? "asks").runtimeMode);
    await connection.call("orchestration.dispatchCommand", { type: "thread.archive", commandId: crypto.randomUUID(), threadId: from.threadId });
  } catch (error) {
    // Kept in the list instead: nothing is lost.
    console.warn("the earlier conversation was not archived", from.threadId, messageOf(error));
  }
}

/** What a switch answers: done, or why not, in the person's words; `card` holds the conversation. */
export type Switched = { ok: true } | { ok: false; why: string; card?: string };

/** What a chat goes on with: a conversation, or an empty one (`/clear`). */
export type ChatTarget = NextConversation | { fresh: true };

/** Why chat `nodeId` cannot turn to another conversation now, as it cannot go to its terminal; null when it can. */
export function whyNotSwitch(nodeId: string): string | null {
  const payload = terminalOf(nodesStore.getState().nodes[nodeId]);
  // One that has said nothing has no terminal view, and can take a conversation all the same.
  const why = whyNotTerminal(nodeId);
  return why === messages(engineMessages).terminal.why.noSession && payload?.engine ? null : why;
}

/** Chat `nodeId` turns to `next`, in place (see above). */
export async function switchChat(nodeId: string, next: ChatTarget): Promise<Switched> {
  await accountsKnown();
  const refused = whyNotSwitch(nodeId);
  if (refused) return { ok: false, why: refused };
  const before = terminalOf(nodesStore.getState().nodes[nodeId])!;
  const from = before.engine!;
  if ("thread" in next && next.thread === from.threadId) return { ok: true };
  if ("session" in next && next.session === from.sessionId) return { ok: true };
  // Nothing said yet, and nothing to leave: `/clear` has nothing to do.
  if ("fresh" in next && !from.launched && !chatOf(nodeId).launched) return { ok: true };
  markCarrying(nodeId, true);
  const held = isLaunching(nodeId);
  markLaunching(nodeId, true);
  let turned: Turned | undefined;
  let changed = false;
  try {
    const connection = await connected();
    const launched = from.launched === true || chatOf(nodeId).launched;
    const current = { ...from, ...(launched ? { launched: true as const } : {}) };
    // Its own conversation picked again, its session not named on the card yet.
    if (launched && "session" in next && !from.sessionId && (await readThreadSession(connection, from.threadId, chatOf(nodeId).records.thread?.activeProviderThreadId)).sessionId === next.session) return { ok: true };
    // Before anything is stopped: one that is held is refused with the chat untouched.
    if ("session" in next) refuseHeld(nodeId, next.session);
    // The agent of the conversation it leaves ends first: never two on one session, and none left running unseen.
    if (launched) await stopAgent(connection, from.threadId);
    turned = await turnTo(connection, nodeId, before, current, "fresh" in next ? { session: crypto.randomUUID() } : next);
    const blocker = chatBlocker(from.threadId, chatOf(nodeId), sendingOf(nodeId));
    if (blocker) throw new Held(messages(engineMessages).terminal.why[blocker]);
    leaveChat(nodeId);
    nodesStore.getState().update(nodeId, turned.payload);
    changed = true;
    const now = terminalOf(nodesStore.getState().nodes[nodeId]);
    try {
      if (now) openChat(nodeId, now);
    } catch (error) {
      console.warn("the chat did not open at once", messageOf(error));
    }
    await turned.done();
    return { ok: true };
  } catch (error) {
    if (!changed) await turned?.undo();
    return { ok: false, why: messageOf(error), ...(error instanceof Held && error.card ? { card: error.card } : {}) };
  } finally {
    markCarrying(nodeId, false);
    if (!held) markLaunching(nodeId, false);
  }
}
