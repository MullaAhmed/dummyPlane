// The page's side of dummyPlane's terminal dock, which stands under the page (`src/chat/terminal/ChatDock.tsx`). The
// app's dock is the one truth of open or closed: the page keeps only what the app last said, and its toggle asks for the
// other. A flag of its own would drift when the dock is closed by its own chevron, or the chat changes. Upstream's
// drawer store is not used: its toggle returns early without a terminal scope, which this page's session has none of.

export type DockState = "open" | "closed" | "off";

export function pageDock({ here, tell }: { here: (threadId: string) => boolean; tell: (threadId: string, open: boolean) => void }) {
  let open = false;
  /** "off": no terminal can open for this thread (a new chat, a read only one, no app around the page). */
  const state = (threadId: string | null | undefined): DockState => (!threadId || !here(threadId) ? "off" : open ? "open" : "closed");
  return {
    state,
    /** What the app says of its dock. */
    hear(next: boolean) {
      open = next;
    },
    toggle(threadId: string) {
      if (state(threadId) !== "off") tell(threadId, !open);
    },
  };
}
