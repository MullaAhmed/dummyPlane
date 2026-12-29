// Inside the Chat view's client (bundled with t3/bridge.ts, ahead of the page's own code). The page keeps the widths of its columns,
// which groups of its list are folded and whether its sidebar shows, in this page's storage, and the page is a new origin at every start of the app: every column went back to its default
// each time. The app keeps them instead (src/chat/client/layout.ts): the page opens with them in its address
// (`#dp-layout=…`), written here into the storage before the page reads it, and says each width the page saves. Its settings go the
// same way, those the app names and no other (src/chat/client/pageSettings.ts).

import { foldsOf, hasLayout, isWidthKey, layoutOf, readFolds, readSidebar, readWidth, settingsOf, sidebarHiddenOf, T3_FOLDS_KEY, T3_SIDEBAR_KEY } from "../src/chat/client/layout";
import { readSetting, T3_SETTINGS_KEY } from "../src/chat/client/pageSettings";

/**
 * A setting the person changed in dummyPlane's Settings: written into the page's storage and told as another tab's write,
 * which the page takes at once (upstream's clientPersistenceStorage.ts listens for it). Only what the app may keep.
 */
export function takeSettings(win: Window, values: unknown) {
  const carried = readSetting(T3_SETTINGS_KEY, JSON.stringify(values ?? null));
  if (carried === null) return;
  const store = win.localStorage;
  try {
    store.setItem(T3_SETTINGS_KEY, JSON.stringify({ ...(JSON.parse(store.getItem(T3_SETTINGS_KEY) ?? "{}") as object), ...(JSON.parse(carried) as object) }));
  } catch {
    return;
  }
  const { StorageEvent: Written } = win as Window & typeof globalThis;
  win.dispatchEvent(new Written("storage", { key: T3_SETTINGS_KEY }));
}

export function keepColumns(win: Window, tell: (message: Record<string, unknown>) => void) {
  const { location, history, localStorage: store } = win;
  // The widths of the last run, before the page's first read; the address loses them, so the router never sees them.
  if (hasLayout(location.hash)) {
    const folds = foldsOf(location.hash);
    const kept: [string, string][] = Object.entries(layoutOf(location.hash)).map(([key, width]) => [key, String(width)]);
    if (folds.length > 0) kept.push([T3_FOLDS_KEY, JSON.stringify(folds)]);
    if (sidebarHiddenOf(location.hash)) kept.push([T3_SIDEBAR_KEY, "false"]);
    kept.push(...Object.entries(settingsOf(location.hash)));
    for (const [key, value] of kept) {
      try {
        store.setItem(key, value);
      } catch {
        // No storage: the columns keep the page's defaults.
      }
    }
    history.replaceState(history.state, "", location.pathname + location.search);
  }
  // Each width the page saves, told to the app. The wrapper only watches: the page's own write is done first and as it was.
  const proto = win.Storage.prototype;
  const save = proto.setItem;
  proto.setItem = function (this: Storage, key: string, value: string) {
    save.call(this, key, value);
    if (this === store && key === T3_FOLDS_KEY) {
      const folds = readFolds(value);
      if (folds !== null) tell({ folds });
    }
    if (this === store && key === T3_SIDEBAR_KEY) {
      const sidebar = readSidebar(value);
      if (sidebar !== null) tell({ sidebar });
    }
    if (this !== store) return;
    const setting = readSetting(key, value);
    if (setting !== null) tell({ setting: { key, value: setting } });
    if (!isWidthKey(key)) return;
    const width = readWidth(value);
    if (width !== null) tell({ layout: { key, width } });
  };
}
