// A chat in auto asks nothing by itself: its delete question is our hook's alone, and Claude may not send it (a setting
// of a project's can keep it from being sent). The engine shows each tool step with Claude's id of the call, which the
// hook is given too: a step that ran and the app's server was never asked about says the hook was not heard, so the turn
// is stopped and the chat says why. It can only tell after the first such step has run, or once one has run for a while.
//
// A step reads "running" as soon as its block of the message is written, but Claude asks its hook about a call only once
// the whole message is (in auto, tried on the engine 0.1.16: three calls of one message, the hooks heard 2 to 10 s after
// their steps began, 0.1 s after the message ended). The engine marks that end itself: the provider turn's token usage is
// written again on the message's last event. A step's clock starts there, not when it appears.
//
// Claude also runs the calls of one message one after the other (but those that only read), and asks its hook about each
// as its turn comes: a second command behind a slow one reads "running" and has not begun. Its clock starts when the one
// before it ends (`waitsItsTurn`); that one, if it runs unheard, is stopped by its own.

import { markHanded } from "./together/handed";
import { messages } from "@/i18n";
import { engineMissedCalls } from "@/ipc/engine";
import { chatStore } from "./chatStore";
import { engineMessages } from "./messages";
import { activeRun, emptyChat, withError, type ChatState } from "./reducer";

/**
 * A step that has been running this long, once the message that asked for it is whole, without our having been asked
 * stops the turn too: a long delete must not finish.
 */
export const WAIT_MS = 5000;

type Raw = Record<string, unknown>;

const object = (value: unknown): Raw | undefined => (typeof value === "object" && value !== null ? (value as Raw) : undefined);

interface Step {
  call: string;
  tool: string;
  /** When it began, in ms since 1970, by the engine's clock. */
  began: number;
  /** Its place in the conversation, the engine's own number: which of two that began in one millisecond came first. */
  place?: number;
  /** It ran: it ended well, or what it printed is there or was left out of the stream, a failed one's too. */
  ran: boolean;
  /** The provider turn whose message asked for it. */
  turn?: string;
  /** The step it is nested in, a sub-agent's, when the engine says so. */
  parent?: string;
  /** It failed: perhaps a call of a tool the session does not have, which never ran (`heard_calls.rs`). */
  failed: boolean;
}

/**
 * How long after its message is whole a failed call that reads as unheard is looked up again, before its turn is stopped.
 * Claude refuses a call as soon as its block is written ("No such tool available", "Task X is not running"), but puts that
 * in the transcript with the rest of the message alone: 20 s later where a long call followed it (measured, 2.1.358).
 */
export const FAILED_AGAIN_MS = 1500;

/** A tool step of Claude's, with the id its hook was given; null for any other item. */
function stepOf(item: Raw): Step | null {
  const ref = object(item.nativeItemRef);
  if (ref?.driver !== "claudeAgent" || typeof ref.nativeId !== "string") return null;
  const named = item.type === "dynamic_tool" && typeof item.toolName === "string" ? item.toolName : null;
  const tool = item.type === "command_execution" ? "Bash" : item.type === "file_change" ? "Edit" : named;
  if (tool === null) return null;
  // A chat's command steps carry neither words nor code, only that they were left out (tried on the engine, 0.1.16).
  const printed = (item.output !== undefined && item.output !== null && item.output !== "") || item.outputOmitted === true;
  const turn = typeof item.providerTurnId === "string" ? item.providerTurnId : undefined;
  const parent = typeof item.parentItemId === "string" ? item.parentItemId : undefined;
  return { call: ref.nativeId, tool, began: Date.parse(String(item.startedAt)), place: typeof item.ordinal === "number" ? item.ordinal : undefined, ran: printed || typeof item.exitCode === "number" || item.status === "completed", turn, parent, failed: item.status === "failed" };
}

/** The tools that run others' calls inside their own: a step beside one that runs may be its sub-agent's, at work now. */
const RUNS_OTHERS = new Set(["Agent", "Task", "Workflow"]);

/** Whether `other` was asked for before `step`: blocks written at once can bear the same millisecond. */
const before = (other: Step, step: Step) =>
  other.began < step.began || (other.began === step.began && other.place !== undefined && step.place !== undefined && other.place < step.place);

/** Whether `step` waits behind an earlier call of its turn that still runs: it has not begun, whatever the engine shows. */
function waitsItsTurn(items: readonly Raw[], step: Step): boolean {
  if (step.turn === undefined) return false;
  return items.some((item) => {
    if (item.status !== "running") return false;
    const other = stepOf(item);
    return other !== null && other.call !== step.call && other.turn === step.turn && other.parent === step.parent && before(other, step) && !RUNS_OTHERS.has(other.tool);
  });
}

/**
 * The message that asked for the step is whole, so its hook should have been heard by now: its turn's token usage was
 * written after the step began (the message's end, or the next one's start). A turn that says nothing of it, or no
 * turn, counts as whole: the watch then waits from the step's start, as it always did, rather than not at all.
 */
export function messageWhole(chat: ChatState, step: Pick<Step, "began" | "turn">): boolean {
  const turn = step.turn === undefined ? undefined : chat.records.turns[step.turn];
  if (turn === undefined || turn.status !== "running") return true;
  const written = Date.parse(String(object(turn.tokenUsage)?.updatedAt));
  return !Number.isFinite(written) || !Number.isFinite(step.began) || written > step.began;
}

/** The chats stopped here whose agent was not told why yet: the stop reads to it as the user's. */
const owed = new Set<string>();

/** The note the next message to `nodeId` must start with, or null: `noteTold` once it arrived. */
export const owedNote = (nodeId: string): string | null => (owed.has(nodeId) ? messages(engineMessages).unaskedNote : null);
/** `/compact`, `/review the tests`: a command runs only from a message's very start, so nothing goes before it. */
const isCommand = (text: string) => /^\/[^\s/]+(?:\s|$)/.test(text);
/** `text` for `nodeId`, whoever it is from, after the note it is owed. Every road to a chat goes through it. */
export function withOwedNote(nodeId: string, text: string): string {
  const note = owedNote(nodeId);
  if (note === null || isCommand(text)) return text;
  const said = `${note}\n\n${text}`;
  // The note is dummyPlane's, whoever wrote what follows: marked so, so that it is never shown as their words (`./together/sender.ts`).
  markHanded(said, "note");
  return said;
}
/** `text` arrived: with the note, unless it was a command, which leaves it for the message after. */
export const noteTold = (nodeId: string, text = "") => void (isCommand(text) || owed.delete(nodeId));

const itemsOf = (nodeId: string): Raw[] => Object.values(chatStore.getState().chats[nodeId]?.records.items ?? {}) as Raw[];

/** Watches every chat's steps, stopping with `stop` the turn of one that ran unasked. Returns how to end the watching. */
export function watchUnheard(stop: (nodeId: string) => void): () => void {
  /** The calls the server was asked about, or is being. */
  const looked = new Set<string>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();

  /** What waits for a message to be whole, to end with the watching. */
  const waiting = new Set<() => void>();
  /** Answers once the messages that asked for `steps` are whole, or their chat is gone. */
  const wholeMessages = (nodeId: string, steps: readonly Step[]) =>
    new Promise<void>((resolve) => {
      const whole = () => {
        const chat = chatStore.getState().chats[nodeId];
        return !chat || steps.every((step) => messageWhole(chat, step));
      };
      if (whole()) return resolve();
      const off = chatStore.subscribe(() => {
        if (!whole()) return;
        off();
        waiting.delete(off);
        resolve();
      });
      waiting.add(off);
    });

  /** The run each chat was stopped in: its "ran unasked" line stands until another begins. */
  const stoppedIn = new Map<string, string | undefined>();

  const look = async (nodeId: string, steps: Step[], again = true) => {
    for (const step of steps) {
      looked.add(step.call);
      clearTimeout(timers.get(step.call));
      timers.delete(step.call);
    }
    const { since, calls } = await engineMissedCalls(steps.map(({ call, tool }) => ({ call, tool })));
    // One that began before the server did was not for this server to hear.
    const missed = steps.filter((step) => calls.includes(step.call) && step.began >= since);
    if (missed.length === 0) return;
    // Failed calls alone: one that Claude refused is told by its transcript, once its message is whole.
    if (again && missed.every((step) => step.failed)) {
      await wholeMessages(nodeId, missed);
      await new Promise((resolve) => setTimeout(resolve, FAILED_AGAIN_MS));
      // Closed meanwhile: there is no turn to stop.
      if (!chatStore.getState().chats[nodeId]) return;
      return look(nodeId, missed, false);
    }
    stoppedIn.set(nodeId, activeRun(chatStore.getState().chats[nodeId] ?? emptyChat)?.id);
    stop(nodeId);
    owed.add(nodeId);
    chatStore.getState().update(nodeId, (chat) => withError(chat, messages(engineMessages).unasked));
  };
  const ask = (nodeId: string, steps: Step[]) => void look(nodeId, steps).catch((error: unknown) => console.warn("steps not looked up", error));

  const unwatch = chatStore.subscribe((state, before) => {
    // A new turn began: the stopped one's line has said what it had to.
    for (const [nodeId, run] of [...stoppedIn]) {
      const now = state.chats[nodeId] && activeRun(state.chats[nodeId]);
      if (!now || now.id === run) continue;
      stoppedIn.delete(nodeId);
      const unasked = messages(engineMessages).unasked;
      chatStore.getState().update(nodeId, (chat) => (chat.errors.includes(unasked) ? { ...chat, errors: chat.errors.filter((error) => error !== unasked) } : chat));
    }
    for (const [nodeId, chat] of Object.entries(state.chats)) {
      const was = before.chats[nodeId]?.records;
      if (chat.records.items === was?.items && chat.records.turns === was?.turns) continue;
      const ran: Step[] = [];
      const items = Object.values(chat.records.items) as Raw[];
      for (const item of items) {
        const step = stepOf(item);
        if (!step || looked.has(step.call)) continue;
        if (step.ran) ran.push(step);
        else if (item.status === "running" && !timers.has(step.call) && messageWhole(chat, step) && !waitsItsTurn(items, step)) {
          timers.set(
            step.call,
            setTimeout(() => {
              const all = itemsOf(nodeId);
              const now = all.find((one) => object(one.nativeItemRef)?.nativeId === step.call && stepOf(one) !== null);
              if (now?.status === "running" && !looked.has(step.call) && !waitsItsTurn(all, step)) ask(nodeId, [step]);
              else timers.delete(step.call);
            }, WAIT_MS),
          );
        }
      }
      if (ran.length > 0) ask(nodeId, ran);
    }
  });
  return () => {
    unwatch();
    timers.forEach(clearTimeout);
    for (const off of waiting) off();
  };
}
