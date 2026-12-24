import { useEffect, useRef } from "react";
import { repeatWhileSeen } from "@/lib/windowSeen";
import type { FileSession } from "./fileSession";

/** Agents write by every means there is: the disk is compared this often. */
const POLL_MS = 2000;

/** The disk compared with the session's file, at once, then regularly and when the window comes back. */
export function useDiskWatch(session: FileSession | null) {
  useEffect(() => {
    if (!session) return;
    const poll = () => session.getState().poll();
    const stop = repeatWhileSeen(poll, POLL_MS);
    window.addEventListener("focus", poll);
    return () => {
      stop();
      window.removeEventListener("focus", poll);
    };
  }, [session]);
}

/** Ctrl+S, in the capture phase, wherever the keyboard is (the tree, the search panel): else WebView2 offers to save the page. */
export function useSaveKey(save: () => void) {
  const latest = useRef(save);
  latest.current = save;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // A keydown with no key (WebView2's autofill sends one) is no Ctrl+S, whatever else it carries.
      if (typeof event.key !== "string" || !(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      event.stopPropagation();
      latest.current();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, []);
}
