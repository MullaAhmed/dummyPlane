// Inside the Chat view's client (bundled with t3/bridge.ts, ahead of T3's own code). T3 keeps the widths of its columns
// in this page's storage, and the page is a new origin at every start of the app: every column went back to its default
// each time. The app keeps them instead (src/chat/client/layout.ts): the page opens with them in its address
// (`#dp-layout=…`), written here into the storage before T3 reads it, and says each width T3 saves.

import { hasLayout, isWidthKey, layoutOf, readWidth } from "../src/chat/client/layout";

export function keepColumns(win: Window, tell: (message: Record<string, unknown>) => void) {
  const { location, history, localStorage: store } = win;
  // The widths of the last run, before T3's first read; the address loses them, so the router never sees them.
  if (hasLayout(location.hash)) {
    for (const [key, width] of Object.entries(layoutOf(location.hash))) {
      try {
        store.setItem(key, String(width));
      } catch {
        // No storage: the columns keep T3's defaults.
      }
    }
    history.replaceState(history.state, "", location.pathname + location.search);
  }
  // Each width T3 saves, told to the app. The wrapper only watches: T3's own write is done first and as it was.
  const proto = win.Storage.prototype;
  const save = proto.setItem;
  proto.setItem = function (this: Storage, key: string, value: string) {
    save.call(this, key, value);
    if (this !== store || !isWidthKey(key)) return;
    const width = readWidth(value);
    if (width !== null) tell({ layout: { key, width } });
  };
}
