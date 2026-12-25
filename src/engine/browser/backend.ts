/**
 * Which browser a chat gets: the built-in one (native WebView2 tabs, Windows) or the engine's streamed one. One place
 * decides, here: `useNativeBackend()` is null while it is being read, then true or false. Nothing outside Windows asks
 * the app at all.
 */
import { useEffect } from "react";
import { createStore, useStore } from "zustand";
import { nativeBrowserAvailable } from "@/ipc/nativeBrowser";

/** Whether this is Windows, the only place the built-in browser runs. */
export const onWindows = (): boolean => typeof navigator !== "undefined" && /windows/i.test(navigator.userAgent);

export const backendStore = createStore<{ native: boolean | null }>()(() => ({ native: onWindows() ? null : false }));

let reading: Promise<boolean> | null = null;

/** Asks the app again (at the start, and after the setting changes). A failed ask, as on an app without the browser, is "no". */
export function refreshBackend(probe: () => Promise<{ available: boolean }> = nativeBrowserAvailable): Promise<boolean> {
  if (!onWindows()) {
    backendStore.setState({ native: false });
    return Promise.resolve(false);
  }
  const asked = (reading = probe().then(
    (answer) => answer.available === true,
    () => false,
  ));
  return asked.then((native) => {
    // An older ask answering late changes nothing.
    if (reading === asked) backendStore.setState({ native });
    return native;
  });
}

/** True: the built-in browser. False: the engine's. Null: not known yet (Windows, before the app has answered). */
export function useNativeBackend(): boolean | null {
  const native = useStore(backendStore, (s) => s.native);
  useEffect(() => {
    if (native === null && reading === null) void refreshBackend();
  }, [native]);
  return native;
}

/** For tests: forget what was read. */
export function resetBackend(): void {
  reading = null;
  backendStore.setState({ native: onWindows() ? null : false });
}
