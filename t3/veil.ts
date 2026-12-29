// A dialog's veil over the whole window, in the app's window alone. The page is a frame: its veil would end at the frame's edge
// and leave the app's bar, rail and side panel lit. So the page says how many dialogs of its own are open, and the app lays
// as many veils round it (src/chat/client/ChatVeil.tsx).

/** A dialog's veil in the page, not on its way out. The search (Ctrl+K) has none, as the app's (./framed.css). */
const VEIL = ':is([data-slot="dialog-backdrop"], [data-slot="alert-dialog-backdrop"]):not([data-ending-style], [data-closed])';

/** Says how many dialogs are open in the page, one over another, each with its veil, as that changes. Returns the stop. */
export function watchVeil(doc: Document, say: (veils: number) => void): () => void {
  let veils = 0;
  const read = () => {
    const now = doc.querySelectorAll(VEIL).length;
    if (now !== veils) say((veils = now));
  };
  // The page puts what floats in portals of its body: only those are watched, never the page itself.
  const inside = new MutationObserver(read);
  const portals = new MutationObserver((changes) => {
    for (const change of changes)
      for (const node of change.addedNodes)
        if (node instanceof HTMLElement && node.id !== "root") inside.observe(node, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-ending-style", "data-closed"] });
    read();
  });
  portals.observe(doc.body, { childList: true });
  return () => {
    portals.disconnect();
    inside.disconnect();
  };
}
