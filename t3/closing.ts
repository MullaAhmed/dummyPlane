// The end of a chat in the page's menus, and what must be known before anything of a chat is stopped.
// - A chat with a card is never deleted from here (the gate refuses it: src-tauri/src/chat_client/gate.rs "delete-bound"). It
//   is closed as from its card: the app asks, closes and offers the Undo (src/chat/closeCards.ts), and nothing stops before
//   the person's yes. The entry has an id of its own, so that a press on Close never becomes a delete.
// - A browser of the person's has no window beside it to ask in: there such a chat's menus have neither.
// - A message sent while the chat waits on an approval that takes no words (an MCP server's request) declines it first: whether
//   the message may go is asked before that.
// Read through the bridge (`t3/bridge.ts`) by the patches of threadActionMenu.logic.ts, Sidebar.tsx, useThreadActionMenu.ts,
// ArchivedThreadsPanel.tsx and useComposerSend.ts.

type Item = { readonly id: string; readonly label: string; readonly icon?: string };

/** Longer than the gate waits for the app (45 s, src-tauri/src/chat_client/mod.rs): the Library's question may stand meanwhile. */
const SAID_WITHIN_MS = 50_000;

export function closingDoors({ hasCard, inWindow, tell, word }: { hasCard: (threadId: string) => boolean; inWindow: boolean; tell: (message: Record<string, unknown>) => void; word: () => string }) {
  const asks = new Map<number, (why: string | null) => void>();
  let last = 0;

  /** What a chat's row offers at its end. */
  const removal = (threadId: string, _version?: number): "delete" | "close" | "none" => (!hasCard(threadId) ? "delete" : inWindow ? "close" : "none");

  return {
    removal,
    closeWord: () => word(),
    /** `items` with the Delete of `threadIds` as `removal` says; `counted`: the entry of several rows. */
    closingItems<T extends Item>(items: readonly T[], threadIds: readonly string[], counted = false): readonly T[] {
      const cards = threadIds.filter(hasCard);
      if (cards.length === 0) return items;
      return items.flatMap((item) => {
        if (item.id !== "delete") return [item];
        if (!inWindow) return [];
        return [{ ...item, ...(item.icon ? { icon: "x" } : {}), id: "dp-close", label: counted ? `${word()} (${cards.length})` : word() } as unknown as T];
      });
    },
    closeChats(threadIds: readonly string[]) {
      const cards = threadIds.filter(hasCard);
      if (cards.length > 0) tell({ close: cards });
    },
    /** Why a message to the chat would be refused now; null when it may go. */
    maySend: (threadId: string): Promise<string | null> =>
      new Promise((resolve) => {
        const ask = (last += 1);
        const said = (why: string | null) => {
          clearTimeout(late);
          asks.delete(ask);
          resolve(why);
        };
        const late = setTimeout(() => said("dummyPlane did not answer in time: try again."), SAID_WITHIN_MS);
        asks.set(ask, said);
        tell({ maySend: { threadId, ask } });
      }),
    heardMaySend: ({ ask, why }: { ask: number; why: string | null }) => asks.get(ask)?.(typeof why === "string" ? why : null),
  };
}
