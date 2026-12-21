/**
 * The lines dummyPlane hands a chat (a linked agent's message, a sub-agent's report): one after another, in the order
 * given. None of them answers or declines what the chat waits on: the engine queues a message behind the work under way. Each is
 * marked an agent's, not the person's word: what they held with Stop stays held.
 */
import { nodesStore, terminalOf } from "@/store/nodes";
import { dropKit, kitReady, sendChatLine } from "../chatSession";
import { chatOf, chatStore } from "../chatStore";
import { engineLink } from "../link";
import { threadCommand } from "../threadCommand";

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
    await give(nodeId, text, ids);
  } catch (error) {
    // Cut with the connection, it may have arrived: the same command asks again, and is taken once.
    if (!connection?.closed) ids.commandId = crypto.randomUUID();
    throw error;
  }
}

async function give(nodeId: string, text: string, { messageId, commandId }: LineIds): Promise<void> {
  const threadId = terminalOf(nodesStore.getState().nodes[nodeId])?.engine?.threadId;
  // A chat that can talk and has its thread takes the line under these ids. Else it is opened first, or launched.
  if (threadId && chatStore.getState().links[nodeId]?.state === "ready" && chatOf(nodeId).launched) {
    await kitReady(nodeId);
    // One the engine lost since is registered again at the line's next try.
    const forget = (error: unknown) => {
      if (error instanceof Error && /Provider instance .* is disabled/.test(`${error.message} ${JSON.stringify((error as { cause?: unknown }).cause ?? "")}`)) dropKit(nodeId);
      throw error;
    };
    await threadCommand(threadId, { type: "message.dispatch", createdBy: "agent", creationSource: "mcp", messageId, text, attachments: [], dispatchMode: { type: "queue_after_active" } }, commandId).catch(forget);
    return;
  }
  await sendChatLine(nodeId, text, { by: "agent", ids: { messageId, commandId } });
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

/** Rejects when the line did not reach the engine, as do those waiting behind it: kept and sent again, in order. */
export function chatLine(nodeId: string, text: string, ids: LineIds): Promise<void> {
  // With none under way, it goes at once.
  const before = tails.get(nodeId);
  const sent = before ? before.then(() => hand(nodeId, text, ids)) : hand(nodeId, text, ids);
  last(nodeId, sent);
  return sent;
}
