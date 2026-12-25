/**
 * What other agents tell a chat at work (a linked agent's message, a sub-agent's report) waits in the app's mailbox
 * (src-tauri/src/agents/mailbox.rs), and the chat's own hook hands it to Claude after its next tool call: it reads it
 * at its next step, its work not stopped. Not the engine's steer: Claude reads a steer even after a Stop and goes on
 * unseen (tried on t3 0.1.16, D:/temp/round-2/chats-everywhere/probe-steer). Not its queue either: a queued message
 * waits for the end of a turn that can last an hour, and a Stop holds it.
 *
 * A letter the hook has not handed over when the chat rests is taken back and sent as a message, which starts a turn.
 * One whose turn was stopped (by the person, or by dummyPlane's watch, which found its hook not heard) is held instead,
 * until the chat works again, the person's word: a stop stays a stop.
 */

import { enginePostLetter, engineTakeLetters, onLettersHanded } from "@/ipc/engine";
import { chatStore } from "../chatStore";
import { activeRun, chatPhase, withHanded, type ChatState } from "../reducer";

/** Handed over at its next step; sent as a message, the chat at rest; held, its turn stopped. */
export type LineOutcome = "handed" | "sent" | "held";

interface Letter {
  id: string;
  text: string;
  /** Sends it as a message. */
  send: () => Promise<void>;
  /** Says what became of it, once. */
  settle: (outcome: LineOutcome) => void;
  fail: (error: unknown) => void;
  /** Taken back from the app's mailbox and kept here: its chat was stopped. */
  held?: true;
}

/** The letters of each chat not handed over or sent yet. */
const letters = new Map<string, Letter[]>();
/** The chats whose letters are being settled, and how far it is. */
const taking = new Map<string, Promise<void>>();

/** The chat works on a turn that can take a letter: not one being stopped. */
export function atWork(chat: ChatState | undefined): boolean {
  const run = chat && activeRun(chat);
  return run !== undefined && !chat?.stopping.includes(run.id);
}

const keep = (nodeId: string, left: Letter[]) => (left.length > 0 ? letters.set(nodeId, left) : letters.delete(nodeId));

function handed(nodeId: string, ids: string[]) {
  const all = letters.get(nodeId) ?? [];
  for (const letter of all) {
    if (!ids.includes(letter.id)) continue;
    // The feed shows it where the agent read it, as the agent's message it is.
    chatStore.getState().update(nodeId, (chat) => withHanded(chat, letter.id, letter.text));
    letter.settle("handed");
  }
  keep(nodeId, all.filter((letter) => !ids.includes(letter.id)));
}

/** Sends `letter` as a message: one that does not go is kept for the chat's next change, and tried again then. */
async function sent(nodeId: string, letter: Letter) {
  try {
    await letter.send();
    keep(nodeId, (letters.get(nodeId) ?? []).filter((one) => one !== letter));
    letter.settle("sent");
  } catch (error) {
    letter.held = true;
    console.warn("a letter was not sent; tried again later", error);
  }
}

/**
 * Where the chat stands decides its letters: at work, the held ones go back to the hook; at rest, those the hook did
 * not hand over are taken back, and sent, or held when its turn was stopped.
 */
export function settleLetters(nodeId: string): Promise<void> {
  // One at a time: a line that waits for them waits for the one under way.
  const under = taking.get(nodeId);
  if (under) return under;
  if (!letters.get(nodeId)?.length) return Promise.resolve();
  const going = settle(nodeId).finally(() => taking.delete(nodeId));
  taking.set(nodeId, going);
  return going;
}

async function settle(nodeId: string): Promise<void> {
  const mine = letters.get(nodeId) ?? [];
  const chat = chatStore.getState().chats[nodeId];
  if (atWork(chat)) {
    for (const letter of mine.filter((one) => one.held)) {
      delete letter.held;
      await enginePostLetter(nodeId, letter.id, letter.text).catch(() => (letter.held = true));
    }
    return;
  }
  const stopped = chat !== undefined && ["stopped", "interrupted"].includes(chatPhase(chat));
  const posted = mine.filter((letter) => !letter.held);
  const back = posted.length > 0 ? new Set((await engineTakeLetters(nodeId)).map((letter) => letter.id)) : new Set<string>();
  // Not given back: the hook handed it over meanwhile, and says so.
  const left = (letters.get(nodeId) ?? []).filter((letter) => letter.held || back.has(letter.id));
  for (const letter of left) {
    if (stopped) {
      letter.held = true;
      letter.settle("held");
    } else await sent(nodeId, letter);
  }
}

let watching = false;
function watch() {
  if (watching) return;
  watching = true;
  void onLettersHanded(({ nodeId, ids }) => handed(nodeId, ids)).catch((error: unknown) => console.warn("letters not heard", error));
  chatStore.subscribe((state, before) => {
    // Cheap once settled: a held letter of a stopped chat asks nothing of the app.
    for (const nodeId of [...letters.keys()]) if (state.chats[nodeId] !== before.chats[nodeId]) void settleLetters(nodeId);
  });
}

/**
 * Leaves `text` (under `id`) for chat `nodeId`, at work: resolves once it is in the mailbox, with what will become of it.
 * `send` sends it as a message if the chat rests first.
 */
export async function leave(nodeId: string, id: string, text: string, send: () => Promise<void>): Promise<{ outcome: Promise<LineOutcome> }> {
  watch();
  let letter!: Letter;
  const outcome = new Promise<LineOutcome>((resolve, reject) => {
    let done = false;
    const once =
      <T>(then: (value: T) => void) =>
      (value: T) => {
        if (done) return;
        done = true;
        then(value);
      };
    letter = { id, text, send, settle: once(resolve), fail: once(reject) };
  });
  // Nobody may be waiting for what becomes of it.
  outcome.catch(() => undefined);
  keep(nodeId, [...(letters.get(nodeId) ?? []), letter]);
  try {
    await enginePostLetter(nodeId, id, text);
  } catch (error) {
    keep(nodeId, (letters.get(nodeId) ?? []).filter((one) => one !== letter));
    throw error;
  }
  // The turn may have ended while it was posted.
  if (!atWork(chatStore.getState().chats[nodeId])) void settleLetters(nodeId);
  return { outcome };
}

/** Whether letters for chat `nodeId` wait, handed over or not: a line at rest goes after them. */
export const hasLetters = (nodeId: string) => (letters.get(nodeId)?.length ?? 0) > 0;

/** For tests: forgets every letter. */
export function forgetLetters() {
  letters.clear();
  taking.clear();
}
