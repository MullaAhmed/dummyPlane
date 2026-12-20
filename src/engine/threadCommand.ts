import { messages } from "@/i18n";
import { engineLink } from "./link";
import { engineMessages } from "./messages";

/**
 * One command about a chat, by its thread: the chat needs no node open here, nor any node at all. Resolves once the
 * engine took it, its news then showing the change; rejects with the engine's own words, or when it is out of reach.
 * `commandId`: the same one again is the same command, which the engine takes once.
 */
export async function threadCommand(threadId: string, what: { type: string } & Record<string, unknown>, commandId: string = crypto.randomUUID()): Promise<void> {
  const { connection } = engineLink;
  if (!connection) throw new Error(messages(engineMessages).outOfReach);
  await connection.call("orchestration.dispatchCommand", { ...what, commandId, threadId });
}
