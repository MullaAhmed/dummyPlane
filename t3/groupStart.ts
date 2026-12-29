// "New chat in group" of the page's list. The gate takes no group with a launch (t3/gate.json), and refuses the whole
// command for it; the group is the card's here, so the app is told instead, just before the launch, and puts the new
// chat's card in that group on the canvas (src/chat/groupStarts.ts). The launch waits for the app to say it heard: it comes
// to the app by another road (the proxy), and could come first.
// Called by the patch of client-runtime/src/operations/commands.ts. A browser of the person's has no window beside it to
// tell: its menu does not offer the entry (the SidebarThreadGroup.tsx patch), and a draft of one goes in no group.

/** Past it the chat starts all the same, in no group at worst. */
export const HEARD_WITHIN_MS = 3_000;

export function groupStarts({ inWindow, tell }: { inWindow: boolean; tell: (message: Record<string, unknown>) => void }) {
  const waiting = new Map<string, () => void>();
  return {
    /** Tells the app that `threadId` is about to be launched in the group `group`; done once it heard. */
    startsIn: (threadId: string, group: string): Promise<void> =>
      new Promise((resolve) => {
        if (!inWindow) return resolve();
        const heard = () => {
          clearTimeout(late);
          waiting.delete(threadId);
          resolve();
        };
        const late = setTimeout(heard, HEARD_WITHIN_MS);
        waiting.set(threadId, heard);
        tell({ startsIn: { threadId, group } });
      }),
    heardStartsIn: ({ threadId }: { threadId: string }) => waiting.get(threadId)?.(),
  };
}
