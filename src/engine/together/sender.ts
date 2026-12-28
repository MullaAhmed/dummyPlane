/**
 * Who a message of a chat came from: the person, another agent, or dummyPlane itself. One reading for the canvas card's
 * feed and for the page's own Chat view (`t3/bridge.ts`, built from this file).
 *
 * Words alone never decide it: anyone can type "[dummyPlane] Message from ...". What decides is a mark only dummyPlane
 * writes. Live, the engine keeps where each message was sent from (`creationSource`, `../reducer.ts`): "mcp" for the
 * app's lines alone (`by`), the chat page being held to "web" by the gate. Read back from a saved session the engine knows
 * nothing of it (`origin` "unknown"), and the app's own marks of what it handed answer (`./handed.ts`). A message with
 * neither mark that opens as the app's lines do is said to be "claimed": it says it is from an agent, nobody checked.
 *
 * Only then are the words read: who, and what, from dummyPlane's opening; what an agent says comes after it, and an
 * opening quoted further down is part of what it says.
 */
import type { FeedRow } from "../feed";
import type { ChatMessage } from "../reducer";
import { handedAs, unwrapPasted, type Handed } from "./handed";

export type Sender =
  /** Another agent: a message (`message`), the task it opened this one with (`task`), or its report (`report`). */
  | { from: "agent"; what: "message" | "task"; name: string; text: string }
  | { from: "agent"; what: "report"; name: string; status: string; text: string }
  /** A sub-agent of the agent's own CLI, whose answer the engine handed back (`ChatMessage.result`). */
  | { from: "agent"; what: "answer"; name: string; status: string; text: string }
  /** dummyPlane itself: a notice, a reminder. */
  | { from: "app"; text: string }
  /** No mark says who wrote it, but it opens as dummyPlane's lines do: "says it is from `name`" (none: from dummyPlane). */
  | { from: "claimed"; name: string | null; text: string };

/** Who sent a message, and what to show of it. */
export interface Who {
  /** Null for the person's own words. */
  sender: Sender | null;
  /** dummyPlane's note before the message after a turn it stopped itself (`owedNote`): its notice, never the sender's words. */
  note: string | null;
  /** The person's words to show: without a CLI's paste wrappers, without the app's note. Empty for a sender's. */
  text: string;
}

/** The openings of `src/mcp/messages.ts`: who, then in brackets how to answer, then the words. */
const MESSAGE = /^\[dummyPlane\] Message from ([^\n]{1,120}?)(?:, an agent of [^\n]{1,160}? linked to you)? \((?:a linked agent|a team agent|an agent linked to you|the Fleet you are wired to|your fleet|your mission's Manager|answer with message_agent)[^)\n]*\): /;
const REPORT = /^\[dummyPlane\] (?:Reminder, the line below went unanswered: )?([^\n]{1,120}?) reported \((\w+)\): /;
const TASK = /^\[dummyPlane · sub-agent of ([^\]\n]{1,120})\] /;
const APP = /^\[dummyPlane\] /;
/** Any opening of dummyPlane's. */
const OPENING = /^\[dummyPlane(?:\]| · )/;
/** What dummyPlane puts before a message after a turn it stopped itself (`owedNote`). */
const NOTE = /^\[dummyPlane\] Your last turn was stopped by dummyPlane, [^\n]*\n\n/;

/** An agent's line, read by its opening; anything else dummyPlane sent is its own notice. */
function lineOf(text: string): Sender {
  const message = MESSAGE.exec(text);
  if (message) return { from: "agent", what: "message", name: message[1]!, text: text.slice(message[0].length) };
  const report = REPORT.exec(text);
  if (report) return { from: "agent", what: "report", name: report[1]!, status: report[2]!, text: text.slice(report[0].length) };
  const task = TASK.exec(text);
  if (task) return { from: "agent", what: "task", name: task[1]!, text: text.slice(task[0].length) };
  return { from: "app", text: text.replace(APP, "") };
}

/** Splits dummyPlane's note from what follows it. */
function split(text: string): { note: string | null; rest: string } {
  const note = NOTE.exec(text)?.[0];
  return note ? { note: note.replace(APP, "").trim(), rest: text.slice(note.length) } : { note: null, rest: text };
}

/**
 * Who sent `message`. `handed`: what the app marked of its words, when the caller knows it already (the chat page asks the
 * app); else it is looked up here, only for a message whose sender the engine does not know, or that opens with a note.
 */
export function whoSent({ text, by, origin, result }: Pick<ChatMessage, "text" | "by" | "origin" | "result">, handed?: Handed | null): Who {
  if (result) return { sender: { from: "agent", what: "answer", name: result.name, status: result.ok ? "done" : "failed", text }, note: null, text: "" };
  const words = unwrapPasted(text);
  const mark = () => (handed === undefined ? handedAs(text) : handed);
  if (by === "agent" || (origin === "unknown" && mark() === "line")) {
    const { note, rest } = split(words);
    return { sender: lineOf(rest), note, text: "" };
  }
  if (NOTE.test(words) && mark() === "note") {
    const { note, rest } = split(words);
    return { sender: null, note, text: rest };
  }
  if (origin === "unknown" && OPENING.test(words)) {
    const read = lineOf(split(words).rest);
    return { sender: { from: "claimed", name: read.from === "agent" ? read.name : null, text: read.text }, note: null, text: "" };
  }
  return { sender: null, note: null, text: words };
}

/** Null for what the person wrote. */
export function senderOf(message: Pick<ChatMessage, "text" | "by" | "origin">, handed?: Handed | null): Sender | null {
  return whoSent(message, handed).sender;
}

/**
 * An agent's mark beside its name, the same wherever its messages show: its initial on a tint of its own. The tints are
 * the app's own, those of the CLIs' marks (`@/agents/catalog`): dummyPlane keeps no colour per agent, and nearly every
 * agent runs on one CLI, so the tint is picked by the name. The initial and the name say who it is; the tint only helps.
 */
const TINTS = ["#e8603a", "#707de3", "#86a174", "#a57be0", "#77b7c0", "#5c86e0"] as const;
export type AgentMark = { initial: string; tint: string };
const tintIndex = (name: string) => {
  let hash = 0;
  for (const ch of name) hash = (Math.imul(hash, 31) + ch.codePointAt(0)!) | 0;
  return Math.abs(hash) % TINTS.length;
};
const initialOf = (name: string) => [...name.trim()].find((ch) => /[\p{L}\p{N}]/u.test(ch))?.toLocaleUpperCase() ?? "?";
export function agentMark(name: string): AgentMark {
  return { initial: initialOf(name), tint: TINTS[tintIndex(name)]! };
}

/**
 * The marks of the agents of one chat, in the order they first spoke: each keeps its own tint unless an agent before it
 * holds it, then takes the next one free, so two agents of one chat differ while there are tints enough.
 */
export function agentMarks(names: Iterable<string>): Record<string, AgentMark> {
  const marks: Record<string, AgentMark> = {};
  const used = new Set<number>();
  for (const name of names) {
    if (marks[name]) continue;
    let at = tintIndex(name);
    for (let step = 0; step < TINTS.length && used.has(at); step++) at = (at + 1) % TINTS.length;
    used.add(at);
    marks[name] = { initial: initialOf(name), tint: TINTS[at]! };
  }
  return marks;
}

/** The rows made here, by the engine's: the same object at each call, so its row is not drawn again. */
const tasks = new WeakMap<FeedRow, FeedRow>();

/**
 * The rows of a chat another agent opened (`spawnedBy`), its first message marked that agent's: it goes with the launch
 * of the thread, which the engine keeps with no word of who sent it. Only with dummyPlane's own opening, and only the first.
 */
export function withTask(rows: readonly FeedRow[], spawned: boolean): readonly FeedRow[] {
  if (!spawned) return rows;
  const at = rows.findIndex((row) => row.kind === "message" && row.entry.role === "user");
  const row = rows[at];
  if (row?.kind !== "message" || row.entry.by || !TASK.test(row.entry.text)) return rows;
  let task = tasks.get(row);
  if (!task) tasks.set(row, (task = { ...row, entry: { ...row.entry, by: "agent" } }));
  return rows.with(at, task);
}
