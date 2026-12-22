/**
 * Who a message of a chat came from. The engine keeps with each message where it was sent from
 * (`creationSource`, `../reducer.ts`), and dummyPlane alone sends as an agent: only such a message is read here, so the same words typed by
 * the person stay theirs. Its opening was written by dummyPlane too: what an agent says comes after it, and an opening
 * quoted further down is part of what it says.
 */
import type { FeedRow } from "../feed";
import type { ChatMessage } from "../reducer";

export type Sender =
  /** Another agent: a message (`message`), the task it opened this one with (`task`), or its report (`report`). */
  | { from: "agent"; what: "message" | "task"; name: string; text: string }
  | { from: "agent"; what: "report"; name: string; status: string; text: string }
  /** dummyPlane itself: a notice, a reminder. */
  | { from: "app"; text: string };

/** The openings of `src/mcp/messages.ts`: who, then in brackets how to answer, then the words. */
const MESSAGE = /^\[dummyPlane\] Message from ([^\n]{1,120}?)(?:, an agent of [^\n]{1,160}? linked to you)? \((?:a linked agent|a team agent|an agent linked to you|the Fleet you are wired to|your fleet|your mission's Manager|answer with message_agent)[^)\n]*\): /;
const REPORT = /^\[dummyPlane\] (?:Reminder, the line below went unanswered: )?([^\n]{1,120}?) reported \((\w+)\): /;
const TASK = /^\[dummyPlane · sub-agent of ([^\]\n]{1,120})\] /;
const APP = /^\[dummyPlane\] /;
/** What dummyPlane puts before a message after a turn it stopped itself (`owedNote`): said with the message, not in place of who sent it. */
const NOTE = /^\[dummyPlane\] Your last turn was stopped by dummyPlane, [^\n]*\n\n/;

/** Null for what the person wrote. */
export function senderOf({ text, by }: Pick<ChatMessage, "text" | "by">): Sender | null {
  if (by !== "agent") return null;
  const note = NOTE.exec(text)?.[0];
  if (note) {
    const rest = senderOf({ text: text.slice(note.length), by });
    if (rest?.from === "agent") return { ...rest, text: note.replace(APP, "") + rest.text };
  }
  const message = MESSAGE.exec(text);
  if (message) return { from: "agent", what: "message", name: message[1], text: text.slice(message[0].length) };
  const report = REPORT.exec(text);
  if (report) return { from: "agent", what: "report", name: report[1], status: report[2], text: text.slice(report[0].length) };
  const task = TASK.exec(text);
  if (task) return { from: "agent", what: "task", name: task[1], text: text.slice(task[0].length) };
  return { from: "app", text: text.replace(APP, "") };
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
