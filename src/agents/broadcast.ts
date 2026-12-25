import { toast } from "sonner";
import { createStore } from "zustand";
import { canvasStore } from "@/canvas/canvasStore";
import { signalWire } from "@/canvas/wireActivity";
import { messages } from "@/i18n";
import type { Activity } from "@/ipc/activity";
import { ptyInterrupt, ptySendText, type AgentId } from "@/ipc/pty";
import { resumeQueue } from "@/engine/chatCommands";
import { sendChatLine, stopChat } from "@/engine/chatSession";
import type { StopBy } from "@/engine/stops";
import { chatOf } from "@/engine/chatStore";
import { isEngineNode } from "@/engine/nodes";
import { activeRun } from "@/engine/reducer";
import { afterBoot } from "@/nodes/terminal/boot";
import { ATTACHES_PASTED_IMAGES } from "@/nodes/terminal/imagePaste";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore, sessionOf } from "@/store/nodes";
import { statusOf, terminalStatusStore } from "@/store/terminalStatus";
import { AGENTS } from "./catalog";
import { heardFromCommandBar } from "./manager";
import { agentsMessages } from "./messages";
import { pauseMessages } from "./pauseMessages";
import { isSlashCommand, spelledFor, takesCommands } from "./slashCommands";

/** "Tout reprendre" only restarts agents dummyPlane paused less than this ago. */
export const RESUME_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * What "Resume" types, on a line of its own: Claude Code puts a
 * prompt interrupted before any answer back in its input, and "continue" must
 * not be glued to it.
 */
const RESUME_TEXT = "\ncontinue";

interface PausedState {
  /** When dummyPlane paused each agent; kept in memory only. */
  pausedAt: Record<string, number>;
  mark: (ids: readonly string[], at: number) => void;
  clear: (ids: readonly string[]) => void;
}

export const pausedStore = createStore<PausedState>()((set) => ({
  pausedAt: {},
  mark: (ids, at) => set((s) => ({ pausedAt: { ...s.pausedAt, ...Object.fromEntries(ids.map((id) => [id, at])) } })),
  clear: (ids) => set((s) => ({ pausedAt: Object.fromEntries(Object.entries(s.pausedAt).filter(([id]) => !ids.includes(id))) })),
}));

// A paused agent that works or waits again (restarted by hand, sent a command)
// or whose process stops is no longer dummyPlane's to resume. Its pause itself
// only ends work: it never makes an agent working.
agentActivityStore.subscribe((state, previous) => {
  const restarted = Object.keys(pausedStore.getState().pausedAt).filter((id) => {
    const activity = state.activities[id];
    return activity !== previous.activities[id] && (activity?.activity === "working" || activity?.activity === "waiting");
  });
  if (restarted.length > 0) pausedStore.getState().clear(restarted);
});
terminalStatusStore.subscribe((state) => {
  const stopped = Object.keys(pausedStore.getState().pausedAt).filter((id) => state.statuses[id]?.state !== "running");
  if (stopped.length > 0) pausedStore.getState().clear(stopped);
});

/** What pause and resume look at. */
export interface AgentFacts {
  agent: AgentId;
  running: boolean;
  activity: Activity | undefined;
  /** A chat run by the engine (`@/engine`): it has no PTY, so the engine stops its run and takes its "continue". */
  chat?: boolean;
  /** dummyPlane paused it (`pausedStore`): the only chat a Resume goes on with, one stopped by hand stays stopped. */
  paused?: boolean;
}

/** A running agent at work, other than a plain shell. */
export function canPause(facts: AgentFacts): boolean {
  return facts.running && facts.agent !== "shell" && facts.activity === "working";
}

/** A running agent that is idle, other than a plain shell; a chat only when dummyPlane paused it. */
export function canResume(facts: AgentFacts): boolean {
  return facts.running && facts.agent !== "shell" && (facts.activity ?? "idle") === "idle" && (!facts.chat || facts.paused === true);
}

/** A message is on its way to chat `id` (its card's Continue, one typed): it goes on with that one, a Resume would send a second. */
const messageOnItsWay = (id: string) => chatOf(id).entries.some((entry) => entry.kind === "message" && entry.pending === true && entry.unsent !== true);

/** The session a command is typed into: a terminal's own, or a Fleet's (`@Fleet` in the command bar). */
function factsOf(id: string): AgentFacts | null {
  const payload = sessionOf(nodesStore.getState().nodes[id]);
  if (!payload) return null;
  return {
    agent: payload.agent,
    running: statusOf(id).state === "running",
    activity: agentActivityStore.getState().activities[id]?.activity,
    ...(payload.engine ? { chat: true, paused: pausedStore.getState().pausedAt[id] !== undefined && !messageOnItsWay(id) } : {}),
  };
}

function nameOf(id: string): string {
  const record = nodesStore.getState().nodes[id];
  if (record?.kind === "fleet") return record.payload.name;
  const payload = sessionOf(record);
  return payload ? payload.name || AGENTS[payload.agent].label : messages(agentsMessages).agentFallback;
}

/**
 * Types `text` into each running terminal of `ids`. Stopped ones,
 * and those whose process dies meanwhile, are ignored and named.
 * An agent waiting for an answer is left alone: the Enter after the text
 * would confirm its dialog's highlighted choice. A `/command`
 * goes to the agents only, never to a plain terminal. `onSent` hears each
 * terminal the text was typed into. `images`, the paths of the images the
 * message carries, go with it (`typeInto`). One whose CLI still starts gets it
 * once its prompt is up (`afterBoot`): typed now, it would be lost in its shell;
 * one whose CLI asks a question first waits for the user, as an agent waiting does.
 * `unattended`: nobody pressed, a loop's turn came, so that a chat asks nothing before it (`engine/undecided.ts`).
 */
export async function sendToAgents(
  ids: readonly string[],
  text: string,
  onSent?: (id: string) => void,
  images: readonly string[] = [],
  { unattended = false } = {},
): Promise<{ sent: number; skipped: string[]; waiting: string[]; unsuited: string[]; without: string[]; starting: string[] }> {
  const waiting: string[] = [];
  const unsuited: string[] = [];
  const without: string[] = [];
  const starting: string[] = [];
  const command = isSlashCommand(text);
  const results = await Promise.all(
    ids.map(async (id) => {
      const booting = afterBoot(id);
      const booted = booting ? await booting : "ready";
      if (booted === "question") {
        waiting.push(nameOf(id));
        return null;
      }
      // Its process ended, or no prompt was read: the line could run in its shell.
      if (booted !== "ready") return nameOf(id);
      const facts = factsOf(id);
      if (!facts) return null;
      if (statusOf(id).state === "starting") {
        // Waiting for its staggered start: not stopped, only not there yet.
        starting.push(nameOf(id));
        return null;
      }
      if (!facts.running) return nameOf(id);
      // A chat takes words, not its CLI's commands: the engine runs no command line for it.
      if (command && (facts.chat || !takesCommands(facts.agent))) {
        unsuited.push(nameOf(id));
        return null;
      }
      // A command of the list, in its CLI's own words; one that CLI has none for is left out, and said.
      const line = command ? spelledFor(facts.agent, text) : text;
      if (line === null) {
        without.push(nameOf(id));
        return null;
      }
      if (facts.activity === "waiting") {
        waiting.push(nameOf(id));
        return null;
      }
      try {
        await typeInto(id, facts.agent, line, images, unattended);
        onSent?.(id);
        return true;
      } catch {
        return nameOf(id);
      }
    }),
  );
  return {
    sent: results.filter((result) => result === true).length,
    skipped: results.filter((result): result is string => typeof result === "string"),
    waiting,
    unsuited,
    without,
    starting,
  };
}

/**
 * Types `text` and the paths of its `images` into a terminal. An agent that attaches an image path pasted alone
 * (Claude Code, Codex) gets each pasted so before the text, as `[Image #N]`; another agent gets them written
 * before the text, as the field once sent them, for it to read. A plain shell gets the text alone: a path the
 * field never showed would run before the command, and open the image.
 */
function typeInto(id: string, agent: AgentId, text: string, images: readonly string[], unattended: boolean): Promise<void> {
  // A chat gets it as a message of the person's, the images' paths written before it for the agent to read.
  if (isEngineNode(id)) {
    const words = [...images, text].join(" ");
    return unattended ? sendChatLine(id, words, { unattended }) : sendChatLine(id, words);
  }
  if (images.length === 0 || agent === "shell") return ptySendText(id, text);
  if (ATTACHES_PASTED_IMAGES.has(agent)) return ptySendText(id, text, images);
  return ptySendText(id, [...images, text].join(" "));
}

/** The agents of `ids` a pause would interrupt: the running ones at work. */
export function pausableAmong(ids: readonly string[]): string[] {
  return ids.filter((id) => {
    const facts = factsOf(id);
    return facts !== null && canPause(facts);
  });
}

/** The agents of `ids` a resume would send "continue" to: idle ones dummyPlane paused less than 24 h ago. */
export function resumableAmong(ids: readonly string[], now = Date.now()): string[] {
  const { pausedAt } = pausedStore.getState();
  return ids.filter((id) => {
    const facts = factsOf(id);
    const at = pausedAt[id];
    return facts !== null && canResume(facts) && at !== undefined && now - at < RESUME_WINDOW_MS;
  });
}

/**
 * Stops the run of chat `id` as its field's Stop does, which holds what waits its turn. False when the engine was not
 * reached, refused, or had no run to stop.
 */
async function stopRun(id: string, by: StopBy): Promise<boolean> {
  const run = activeRun(chatOf(id));
  if (!run) return false;
  await stopChat(id, by);
  // It reads stopping once asked, and no more if the call failed; or it settled already.
  return chatOf(id).stopping.includes(run.id) || activeRun(chatOf(id))?.id !== run.id;
}

/** Interrupts the agents of `ids` that are at work, and remembers them for "Resume all": who was, and who could not be. */
async function interrupt(ids: readonly string[], by: StopBy, now: number): Promise<{ done: string[]; failed: string[] }> {
  const targets = pausableAmong(ids);
  const stopped = await Promise.all(targets.map((id) => (isEngineNode(id) ? stopRun(id, by) : ptyInterrupt(id)).catch(() => false)));
  const done = targets.filter((_, at) => stopped[at]);
  pausedStore.getState().mark(done, now);
  return { done, failed: targets.filter((_, at) => !stopped[at]) };
}

/** `interrupt`, for a caller that only counts them. `by`: who asks: a chat the person paused reads Stopped, any other Interrupted. */
export async function pauseAgents(ids: readonly string[], by: StopBy, now = Date.now()): Promise<number> {
  return (await interrupt(ids, by, now)).done.length;
}

/**
 * "continue" to one paused agent. A chat gets it as a message of the person's, then its held queue goes on. Its mark is
 * taken before the send, so that a second press sends nothing, and given back if the send fails.
 */
async function goOn(id: string): Promise<boolean> {
  const at = pausedStore.getState().pausedAt[id];
  pausedStore.getState().clear([id]);
  try {
    if (!isEngineNode(id)) await ptySendText(id, RESUME_TEXT);
    else {
      await sendChatLine(id, RESUME_TEXT.trim());
      await resumeQueue(id);
    }
    return true;
  } catch {
    if (at !== undefined) pausedStore.getState().mark([id], at);
    return false;
  }
}

/** Sends "continue" to the idle agents of `ids` dummyPlane paused less than 24 h ago. */
export async function resumeAgents(ids: readonly string[], now = Date.now()): Promise<number> {
  const targets = resumableAmong(ids, now);
  const resumed = await Promise.all(targets.map(goOn));
  return resumed.filter(Boolean).length;
}

/** "Resume" of one agent: an explicit request, so no 24 h limit. */
export async function resumeAgent(id: string): Promise<boolean> {
  const facts = factsOf(id);
  if (!facts || !canResume(facts)) return false;
  if (await goOn(id)) return true;
  // The process died between the click and the send.
  const t = messages(agentsMessages).broadcast;
  toast.warning(t.resumeFailed(nameOf(id)), { description: t.resumeFailedNext });
  return false;
}

/** A toast of who a send left out: how many and why, then who, and what to do. */
export interface LeftOut {
  title: string;
  description: string;
}

/** "2 stopped agents skipped" / "Cyborg, Flash". */
export function skippedText(names: readonly string[]): LeftOut | null {
  return names.length === 0 ? null : messages(agentsMessages).broadcast.skipped(names);
}

/** "1 starting agent skipped" / "Cyborg: try again in a moment". */
export function startingText(names: readonly string[]): LeftOut | null {
  return names.length === 0 ? null : messages(agentsMessages).broadcast.starting(names);
}

/** "1 waiting agent skipped" / "Aquaman: answer in its terminal". */
export function waitingText(names: readonly string[]): LeftOut | null {
  return names.length === 0 ? null : messages(agentsMessages).broadcast.waiting(names);
}

/** "1 plain terminal skipped" / "Cyborg: / commands only go to agents". */
export function unsuitedText(names: readonly string[]): LeftOut | null {
  return names.length === 0 ? null : messages(agentsMessages).broadcast.unsuited(names);
}

/** "/fast not sent to Cyborg" / "Its CLI has no such command". */
export function withoutText(command: string, names: readonly string[]): LeftOut | null {
  return names.length === 0 ? null : messages(agentsMessages).broadcast.without(command, names);
}

export function pausedText(count: number): string {
  return messages(agentsMessages).broadcast.paused(count);
}

export function resumedText(count: number): string {
  return messages(agentsMessages).broadcast.resumed(count);
}

/**
 * The command bar's and the fleet's send, with the toasts of ignored agents; `images`, the paths of its attachments.
 * How many terminals it reached.
 */
export async function sendCommand(ids: readonly string[], text: string, images: readonly string[] = []): Promise<number> {
  // The wires reaching the agents show the command going down them.
  const reached: string[] = [];
  const onSent = (id: string) => {
    reached.push(id);
    signalWire(id, "toAgent");
  };
  const { sent, skipped, waiting, unsuited, without, starting } = await sendToAgents(ids, text, onSent, images);
  // "You are the manager", sent from the bar, marks who got it (`./manager.ts`).
  heardFromCommandBar(reached, text);
  const word = /^\s*(\/[\w-]+)/.exec(text)?.[1] ?? text;
  for (const warning of [skippedText(skipped), startingText(starting), waitingText(waiting), unsuitedText(unsuited), withoutText(word, without)]) {
    if (warning) toast.warning(warning.title, { description: warning.description });
  }
  return sent;
}

/** "Tout mettre en pause" of the chips, a group or a fleet. */
export async function pauseAll(ids: readonly string[]) {
  const { done, failed } = await interrupt(ids, "person", Date.now());
  // One that could not be stopped goes on working: said, and not counted.
  if (failed.length > 0) {
    const t = messages(pauseMessages).notPaused(failed.map(nameOf));
    toast.warning(t.title, { description: t.description });
  }
  if (done.length > 0 || failed.length === 0) (done.length > 0 ? toast.success : toast.info)(pausedText(done.length));
}

/** "Tout reprendre" of the chips, a group or a fleet. */
export async function resumeAll(ids: readonly string[]) {
  const count = await resumeAgents(ids);
  (count > 0 ? toast.success : toast.info)(resumedText(count));
}

/** The terminals of the workspace on screen. */
export function workspaceTerminalIds(): string[] {
  const { nodes } = nodesStore.getState();
  return canvasStore.getState().nodeIds.filter((id) => nodes[id]?.kind === "terminal");
}
