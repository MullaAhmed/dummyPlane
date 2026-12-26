/*
 * dummyPlane's own, beyond the chat engine. The engine (t3 0.1.16) closes a chat's browser tabs when the chat is deleted, but not
 * when it is archived: an archived chat's tab went on drawing its page, with nothing left to show it (a moving page,
 * measured: 2 to 3 cores until the app closed). Both reach the list of chats as the same news, `thread.removed`, so at
 * that news the chat's tabs are closed here; a deleted chat has none left, and the call finds nothing to close.
 */
import type { EngineConnection } from "../connection";
import { tabSleep } from "./sleep";

/** The chat the list says is gone (archived or deleted), from one item of its stream. */
export function removedThread(item: unknown): string | null {
  if (typeof item !== "object" || item === null) return null;
  const { kind, threadId } = item as { kind?: unknown; threadId?: unknown };
  return kind === "thread.removed" && typeof threadId === "string" && threadId !== "" ? threadId : null;
}

/** Whether an item of the list's stream is the list read whole: a chat it leaves out is archived or deleted. */
export const isWholeList = (item: unknown): boolean => typeof item === "object" && item !== null && (item as { kind?: unknown }).kind === "snapshot";

/** Closes every tab of a chat that is gone, and forgets those of its tabs that sleep. Answers the tabs it closed. */
export async function closeTabsOf(connection: Pick<EngineConnection, "call">, threadId: string): Promise<string[]> {
  for (const tab of tabSleep.all()) if (tab.threadId === threadId) tabSleep.forget(threadId, tab.tabId);
  const list = (await connection.call("preview.list", { threadId })) as { sessions?: { threadId?: string; tabId?: string }[] } | undefined;
  const tabs = (list?.sessions ?? []).flatMap((tab) => (tab.tabId && (tab.threadId ?? threadId) === threadId ? [tab.tabId] : []));
  const closed: string[] = [];
  for (const tabId of tabs) {
    try {
      await connection.call("preview.close", { threadId, tabId });
      closed.push(tabId);
    } catch (error) {
      console.warn("a gone chat's tab was not closed", threadId, tabId, error);
    }
  }
  return closed;
}
