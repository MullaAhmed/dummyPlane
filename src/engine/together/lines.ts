/**
 * The lines dummyPlane hands a chat (a linked agent's message, a sub-agent's report): one after another, in the order
 * given. None of them answers or declines what the chat waits on, nor stops its work: a chat at work is handed them by
 * its hook after its next tool call (`./mailbox.ts`), one at rest gets them as messages. Each is marked an agent's, not
 * the person's word: what they held with Stop stays held.
 */
import { nodesStore, sessionOf } from "@/store/nodes";
import { dropKit, kitReady, sendChatLine } from "../chatSession";
import { chatOf, chatStore } from "../chatStore";
import { engineLink } from "../link";
import { threadCommand } from "../threadCommand";
import { noteTold, withOwedNote } from "../unheardCalls";
import { markHanded } from "./handed";
import { atWork, hasLetters, leave, settleLetters, type LineOutcome } from "./mailbox";

export type { LineOutcome } from "./mailbox";

/**
 * A line's own ids, kept for its next try: the engine takes one message of one id once. It also goes on refusing a
 * command it refused once, so the command's id is a new one after a refusal (`hand`).
 */
export interface LineIds {
  messageId: string;
  commandId: string;
}

export const lineIds = (): LineIds => ({ messageId: crypto.randomUUID(), commandId: crypto.randomUUID() });

/** The last line under way for each chat. */
const tails = new Map<string, Promise<void>>();

async function hand(nodeId: string, text: string, ids: LineIds): Promise<void> {
  const { connection } = engineLink;
  try {
    await dispatchLine(nodeId, text, ids);
  } catch (error) {
    // Cut with the connection, it may have arrived: the same command asks again, and is taken once.
    if (!connection?.closed) ids.commandId = crypto.randomUUID();
    throw error;
  }
}

async function dispatchLine(nodeId: string, text: string, { messageId, commandId }: LineIds): Promise<void> {
  const threadId = sessionOf(nodesStore.getState().nodes[nodeId])?.engine?.threadId;
  // A chat that can talk and has its thread takes the line under these ids. Else it is opened first, or launched.
  if (threadId && chatStore.getState().links[nodeId]?.state === "ready" && chatOf(nodeId).launched) {
    await kitReady(nodeId);
    // One the engine lost since is registered again at the line's next try.
    const forget = (error: unknown) => {
      if (error instanceof Error && /Provider instance .* is disabled/.test(`${error.message} ${JSON.stringify((error as { cause?: unknown }).cause ?? "")}`)) dropKit(nodeId);
      throw error;
    };
    const said = withOwedNote(nodeId, text);
    markHanded(said);
    await threadCommand(threadId, { type: "message.dispatch", createdBy: "agent", creationSource: "mcp", messageId, text: said, attachments: [], dispatchMode: { type: "queue_after_active" } }, commandId).catch(forget);
    noteTold(nodeId, text);
    return;
  }
  await sendChatLine(nodeId, text, { by: "agent", ids: { messageId, commandId } });
}

/** What became of a line, wrapped: a promise in a promise would be waited for at once. */
interface Given {
  outcome: Promise<LineOutcome>;
}

async function give(nodeId: string, text: string, ids: LineIds): Promise<Given> {
  // At work, it waits for the chat's next step; the engine's queue would hold it to the turn's end.
  if (chatOf(nodeId).launched && atWork(chatStore.getState().chats[nodeId])) return leave(nodeId, ids.messageId, text, () => hand(nodeId, text, ids));
  // What waited before it goes first.
  if (hasLetters(nodeId)) await settleLetters(nodeId);
  await hand(nodeId, text, ids);
  return { outcome: Promise.resolve("sent") };
}

function last(nodeId: string, tail: Promise<void>) {
  tails.set(nodeId, tail);
  const done = () => {
    if (tails.get(nodeId) === tail) tails.delete(nodeId);
  };
  tail.then(done, done);
}

/** Whether a line is on its way to the chat. */
export const lineUnderWay = (nodeId: string) => tails.has(nodeId);

/** Runs `task` now, with no line under way, and has the lines given meanwhile go after it, whatever became of it. */
export function betweenLines(nodeId: string, task: () => Promise<void>): Promise<void> {
  const done = task();
  last(nodeId, done.catch(() => undefined));
  return done;
}

/**
 * Resolves with what became of the line: handed to the chat at work after its step, sent to it at rest, or held, its
 * turn stopped. Rejects when it did not reach the engine, as do those waiting behind it: kept and sent again, in order.
 */
export function chatLine(nodeId: string, text: string, ids: LineIds): Promise<LineOutcome> {
  // With none under way, it goes at once; one left in the mailbox does not hold the next back.
  const before = tails.get(nodeId);
  const given = before ? before.then(() => give(nodeId, text, ids)) : give(nodeId, text, ids);
  last(
    nodeId,
    given.then(() => undefined),
  );
  return given.then((one) => one.outcome);
}
