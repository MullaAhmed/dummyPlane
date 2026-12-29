/**
 * "Continue as chat" (the user, 2026-12-21): an old Claude terminal goes on as a chat of the engine with the same
 * conversation, in place: the same node, so its wires, group, cards, sub-agents, steps and note stay. Its process is
 * stopped first, and no other process may hold its session (never two on one session); its session is imported
 * (`./sessions.ts`) and the thread gated (its mode, never above what the terminal ran under, then its kit, which brings
 * the guard) before the node turns into a chat. Any failure before that last change gives the terminal back as it was,
 * resumed if it ran, and holds back what the import brought.
 */
import { presetApplies } from "@/agentPresets/fingerprint";
import { launchPresetOf } from "@/agentPresets/launch";
import { effectivePermission, underMission } from "@/agents/spawn";
import { isLaunching, markLaunching } from "@/agents/spawnFamily";
import { messages } from "@/i18n";
import { claudeSessionLive, claudeSessionTurns, claudeTerminalSession } from "@/ipc/claudeSessions";
import { MANAGER_ROLE } from "@/ipc/pty";
import { isCarrying, markCarrying } from "@/nodes/terminal/carrying";
import { hasUnsentInput } from "@/nodes/terminal/draft";
import { releaseTerminal, resumeTerminal, stopTerminal } from "@/nodes/terminal/registry";
import type { ChatMode, TerminalPayload, TerminalVisit } from "@/nodes/types";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore, terminalOf } from "@/store/nodes";
import { isRestarting, isRunning, statusOf, waitForExit } from "@/store/terminalStatus";
import { openChat } from "./chatSession";
import { modeSettings } from "./chatMode";
import { messageOf } from "./connection";
import { accountsKnown, launchModel, MODE_OF_PERMISSION, onOtherAccount } from "./launchChat";
import { markGating } from "./imports";
import { nodeOfThread } from "./nodes";
import { engineMessages } from "./messages";
import { connected, forget, gateThread, holdBack, importSession, NotImported, setThreadRuntime, unarchive } from "./sessions";
import { chatChoices, kitShapeOf } from "./together/choices";
import { Held, refuseHeld, turnTo, type Turned } from "./switchConversation";
import { markSwitching, RECORD_POLL_MS, switchingOf } from "./viewSwitch";

const t = () => messages(engineMessages).carry;

/** How long a stopped terminal's process has to end. */
const EXIT_MS = 10_000;
/** How long a session record of a process just stopped may still say it lives (Claude removes it as it ends). */
const RECORD_MS = 5_000;

/** The node a chat of thread `threadId` is, if any. */
export const chatOfThread = (threadId: string): string | undefined => nodeOfThread(threadId);

/** Why node `nodeId` cannot go on as a chat now, in the person's words; null when it can. Read the accounts first (`accountsKnown`). */
export function whyNotConvertible(nodeId: string): string | null {
  const why = t().why;
  const payload = terminalOf(nodesStore.getState().nodes[nodeId]);
  if (!payload || nodesStore.getState().isClosed(nodeId)) return why.gone;
  if (payload.engine) return why.already;
  if (isCarrying(nodeId)) return why.busy;
  if (payload.agent !== "claude" || payload.oneShot) return why.notClaude;
  if (!payload.sessionId) return why.noSession;
  if (payload.ollama) return why.ollama;
  if (onOtherAccount(payload.accountId)) return why.otherAccount;
  // A mission's Manager and its team go on as chats (step 6); a Fleet's own session waits for step 7.
  if (payload.role && payload.role !== MANAGER_ROLE) return why.mission;
  // A chat in terminal view leaves its Remote Control as it goes back (`backToChat`); an old terminal turns it off first.
  if (payload.remoteControl && !payload.chatAside) return why.remote;
  // Nor while its CLI's prompt is not up yet after a switch: its chat is still drawn over it, and every way back waits.
  if (isRestarting(nodeId) || statusOf(nodeId).state === "starting" || switchingOf(nodeId)?.starting) return why.starting;
  if (isRunning(nodeId)) {
    const activity = agentActivityStore.getState().activities[nodeId]?.activity;
    if (activity === "working") return why.working;
    if (activity === "waiting") return why.waiting;
  }
  if (hasUnsentInput(nodeId)) return why.typing;
  return null;
}

/** Whether the "Continue as chat" of node `nodeId` can go now (`whyNotConvertible`). */
export const convertible = (nodeId: string): boolean => whyNotConvertible(nodeId) === null;

/** What "Continue as chat" answers: done, or why not, in the person's words. */
export type Carried = { ok: true } | { ok: false; why: string; card?: string };

/** A refusal raised on the way, its words the person's already. */
class Refused extends Error {}

/** Whether a process other than the engine's holds session `sessionId`, waiting `ms` at most for a record to clear. */
async function heldElsewhere(sessionId: string, ms: number): Promise<boolean> {
  const until = Date.now() + ms;
  for (;;) {
    if (!(await claudeSessionLive(sessionId).catch(() => false))) return false;
    if (Date.now() >= until) return true;
    await new Promise((resolve) => setTimeout(resolve, RECORD_POLL_MS));
  }
}

/** How the terminal ran, as its chat's: its permission (its own, else its preset's) as a mode, never above auto; its model. */
async function chatSettingsOf(nodeId: string, payload: TerminalPayload): Promise<{ mode: ChatMode; model: string }> {
  const permission = await effectivePermission(nodeId, payload);
  const preset = !payload.model && presetApplies(payload) ? await launchPresetOf(nodeId, payload).then(({ preset }) => preset, () => undefined) : undefined;
  return { mode: permission ? MODE_OF_PERMISSION[permission] : "auto", model: payload.model || preset?.model || (await launchModel(payload.cwd)) };
}

/** What node `nodeId`'s terminal view added to its session from `since` on, as its chat's one marker row (`TerminalVisit`). */
async function visitOf(sessionId: string, since: string | undefined): Promise<TerminalVisit> {
  const back = new Date().toISOString();
  const turns = since ? await claudeSessionTurns(sessionId, since).catch(() => null) : null;
  return { from: turns?.from ?? since ?? back, to: turns?.to ?? back, turns: turns?.turns ?? 0, text: turns?.text ?? "" };
}

/**
 * The way back of a chat in terminal view (`./continueAsTerminal.ts`): no import, its thread is its own. Its CLI is stopped
 * and its process must end, nothing else may hold its session, its thread asks again as its chat's saved mode says
 * (whatever was picked in the terminal), and the node is its chat again, with one marker row for what was said in the
 * terminal (the engine's next turn reads it all from the session: the engine resumes at the transcript's end, probe P1).
 * Remote Control ends with the terminal. Any failure before the change gives the terminal back as it was.
 *
 * The terminal may hold another conversation by now (`/resume`, `/clear`, `/branch` in its CLI): the chat turns to that
 * one (`./switchConversation.ts`). Which it is, its Claude's session record says while it runs; once it is stopped, what
 * its status line last reported (`@/nodes/terminal/claudeSessions`), kept on the card over a restart of the app.
 */
async function backToChat(nodeId: string, payload: TerminalPayload): Promise<Carried> {
  const aside = payload.chatAside!;
  const ran = isRunning(nodeId);
  markCarrying(nodeId, true);
  // Its card and its switch say so from the press on: what follows waits for its terminal to end.
  markSwitching(nodeId, "chat");
  const held = isLaunching(nodeId);
  markLaunching(nodeId, true);
  let stopped = false;
  let changed = false;
  let turned: Turned | undefined;
  try {
    // The engine first: one that cannot be reached leaves the terminal as it is, untouched.
    const connection = await connected();
    const running = ran ? await claudeTerminalSession(nodeId).catch(() => null) : null;
    // What the card last heard of it: read again, a report may have come meanwhile.
    const sessionId = running ?? terminalOf(nodesStore.getState().nodes[nodeId])?.sessionId ?? aside.sessionId;
    if (!sessionId) throw new Refused(t().why.noSession);
    const moved = sessionId !== (aside.sessionId ?? sessionId);
    // Given back, it resumes the conversation it showed.
    if (running) nodesStore.getState().update(nodeId, { sessionId: running });
    // One a card holds is refused before the terminal is stopped.
    if (moved) refuseHeld(nodeId, sessionId);
    if (payload.stoppedIdle || payload.stoppedFinished) nodesStore.getState().update(nodeId, { stoppedIdle: undefined, stoppedFinished: undefined });
    if (ran) {
      stopped = true;
      stopTerminal(nodeId);
      await waitForExit(nodeId, EXIT_MS);
      if (isRunning(nodeId)) throw new Refused(t().stillRunning);
    }
    // Never two processes on one session: its CLI still ending, or a `claude` of the person's.
    if (await heldElsewhere(sessionId, stopped ? RECORD_MS : 0)) throw new Refused(t().why.live);
    // Its saved mode, never one picked in the terminal: the switch set the thread to ask, and only its runtime mode. Set
    // while its transcript is read: neither waits for the other (a long chat's is tens of MB).
    let visit: TerminalVisit | undefined;
    if (moved) {
      // What was said before it turned away is the conversation it leaves': its row there, when it comes back.
      const said = aside.sessionId ? await visitOf(aside.sessionId, aside.asideAt) : undefined;
      const leaving = said && said.turns > 0 ? { ...aside, visits: [...(aside.visits ?? []), said] } : aside;
      turned = await turnTo(connection, nodeId, { ...payload, permission: undefined, sessionId: undefined, engine: aside }, leaving, { session: sessionId });
    }
    else [visit] = await Promise.all([visitOf(sessionId, aside.asideAt), setThreadRuntime(connection, aside.threadId, modeSettings(aside.mode).runtimeMode)]);
    // Once more before the change: nothing started this session meanwhile.
    if (isRunning(nodeId) || (await heldElsewhere(sessionId, 0))) throw new Refused(t().why.live);
    releaseTerminal(nodeId);
    const { asideAt: _went, ...chat } = aside;
    nodesStore.getState().update(nodeId, {
      ...turned?.payload,
      engine: turned ? { ...turned.payload.engine, ...(turned.visit ? { visits: [...(turned.payload.engine.visits ?? []), turned.visit] } : {}) } : { ...chat, sessionId, visits: [...(aside.visits ?? []), visit!] },
      chatAside: undefined,
      sessionId: undefined,
      underChat: undefined,
      permission: undefined,
      remoteControl: undefined,
      stoppedIdle: undefined,
      stoppedFinished: undefined,
    });
    changed = true;
    const now = terminalOf(nodesStore.getState().nodes[nodeId]);
    try {
      if (now) openChat(nodeId, now);
    } catch (error) {
      console.warn("the chat did not open at once", messageOf(error));
    }
    await turned?.done();
    return { ok: true };
  } catch (error) {
    markCarrying(nodeId, false);
    if (!changed) {
      await turned?.undo();
      if (stopped) resumeTerminal(nodeId);
      else if (payload.stoppedIdle || payload.stoppedFinished) nodesStore.getState().update(nodeId, { stoppedIdle: payload.stoppedIdle, stoppedFinished: payload.stoppedFinished });
    }
    return { ok: false, why: messageOf(error), ...(error instanceof Held && error.card ? { card: error.card } : {}) };
  } finally {
    markCarrying(nodeId, false);
    markSwitching(nodeId, undefined);
    if (!held) markLaunching(nodeId, false);
  }
}

/** Carries node `nodeId`, an old Claude terminal, over into a chat with the same conversation (see above); a chat in terminal view back to its chat. */
export async function continueAsChat(nodeId: string): Promise<Carried> {
  await accountsKnown();
  const refused = whyNotConvertible(nodeId);
  if (refused) return { ok: false, why: refused };
  const payload = terminalOf(nodesStore.getState().nodes[nodeId])!;
  if (payload.chatAside) return backToChat(nodeId, payload);
  const sessionId = payload.sessionId!;
  const ran = isRunning(nodeId);
  markCarrying(nodeId, true);
  markSwitching(nodeId, "chat");
  // Nothing is handed to it meanwhile: a line typed now would wake its CLI or land in its shell.
  const held = isLaunching(nodeId);
  markLaunching(nodeId, true);
  let stopped = false;
  let connection: Awaited<ReturnType<typeof connected>> | undefined;
  let brought: string[] = [];
  let gated: string | undefined;
  let onKit: string | undefined;
  let carried = false;
  try {
    // The engine first: one that cannot be reached leaves the terminal as it is, untouched.
    connection = await connected();
    const settings = await chatSettingsOf(nodeId, payload);
    // An idle-stopped terminal would be woken by a message: it is being carried, no longer asleep.
    if (payload.stoppedIdle || payload.stoppedFinished) nodesStore.getState().update(nodeId, { stoppedIdle: undefined, stoppedFinished: undefined });
    if (ran) {
      stopped = true;
      stopTerminal(nodeId);
      await waitForExit(nodeId, EXIT_MS);
      if (isRunning(nodeId)) throw new Refused(t().stillRunning);
    }
    // Never two processes on one session: a `claude` of the person's own, or this one's still ending.
    if (await heldElsewhere(sessionId, stopped ? RECORD_MS : 0)) throw new Refused(t().why.live);
    const imported = await importSession(connection, sessionId, payload.cwd, (threadId) => chatOfThread(threadId) !== undefined);
    brought = imported.others;
    const { threadId } = imported;
    if (!threadId) throw new NotImported();
    if (chatOfThread(threadId)) throw new Refused(t().why.chatAlready);
    // Nothing opens it from a list while it gets its card (`heldImport`).
    gated = threadId;
    markGating(threadId, true);
    brought = [...brought, threadId];
    const effort = payload.effort;
    const instance = await gateThread(connection, threadId, {
      kitNode: nodeId,
      // A Manager of the person's switch is an agent that hands out work: an agent's kit, with what its terminal had.
      // A Decider's kit is a new Decider chat's (`@/autonomy/decider`): its role's, its "ask" no push rule of its own.
      shape: kitShapeOf(nodeId, payload.decider ? { ...payload, permission: undefined } : payload),
      cwd: payload.cwd,
      mode: settings.mode,
      model: settings.model,
      effort,
      choices: await chatChoices(nodeId, payload),
      title: payload.name,
    });
    // On its kit now: held back, it would open from the archive as any chat. Deleted instead, should anything fail.
    brought = imported.others;
    onKit = threadId;
    if (imported.archived) await unarchive(connection, threadId);
    // Once more before the change: nothing started this session meanwhile.
    if (isRunning(nodeId) || (await heldElsewhere(sessionId, 0))) throw new Refused(t().why.live);
    // Only now does the node become a chat: the thread is guarded, in its mode, and named as its agent.
    releaseTerminal(nodeId);
    // Working for a mission, it keeps its permission: its kit refuses git push under it, and the mission's end takes it back.
    const kept = underMission(nodeId) ? payload.permission : undefined;
    nodesStore.getState().update(nodeId, {
      sessionId: undefined,
      permission: kept,
      remoteControl: undefined,
      model: undefined,
      effort: undefined,
      ollama: undefined,
      stoppedIdle: undefined,
      stoppedFinished: undefined,
      engine: { threadId, model: settings.model, mode: settings.mode, ...(effort ? { effort } : {}), instance, launched: true },
    });
    carried = true;
    const chat = terminalOf(nodesStore.getState().nodes[nodeId]);
    try {
      if (chat) openChat(nodeId, chat);
    } catch (error) {
      // It is a chat now: the card opens it again when shown.
      console.warn("the carried chat did not open at once", messageOf(error));
    }
    return { ok: true };
  } catch (error) {
    // Its conversation is where it was: its terminal goes on with it, resumed if it ran, asleep again if it slept.
    markCarrying(nodeId, false);
    if (!terminalOf(nodesStore.getState().nodes[nodeId])?.engine) {
      if (stopped) resumeTerminal(nodeId);
      else if (payload.stoppedIdle || payload.stoppedFinished) nodesStore.getState().update(nodeId, { stoppedIdle: payload.stoppedIdle, stoppedFinished: payload.stoppedFinished });
    }
    return { ok: false, why: messageOf(error) };
  } finally {
    // What the import brought besides, and the session's own thread on a failure: out of every list, asking before it acts.
    if (connection && brought.length > 0) await holdBack(connection, brought);
    if (connection && onKit && !carried) await forget(connection, [onKit]);
    if (gated) markGating(gated, false);
    markCarrying(nodeId, false);
    markSwitching(nodeId, undefined);
    if (!held) markLaunching(nodeId, false);
  }
}
