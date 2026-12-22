// dummyPlane override of apps/web/src/components/chat/ChatTerminalDrawers.tsx: no terminal of the engine's. A shell
// the page opens would be one as the person, in any folder, past the delete guard (the review of 4e251b29, F4): the
// proxy refuses `terminal.*` and its session has no terminal scope. The drawer's toggle opens dummyPlane's own
// terminal dock instead, under the page (`src/chat/terminal/ChatDock.tsx`), for the thread on screen.
import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import { useEffect } from "react";

type Bridge = { terminal?: (threadId: string | null, open: boolean) => void };

export function ChatTerminalDrawers(props: { readonly activeThreadKey: string | null; readonly activeTerminalOpen: boolean }) {
  const threadId = props.activeThreadKey ? (parseScopedThreadKey(props.activeThreadKey)?.threadId ?? null) : null;
  const open = props.activeTerminalOpen && threadId !== null;
  useEffect(() => {
    (window as unknown as { __dpBridge?: Bridge }).__dpBridge?.terminal?.(threadId, open);
  }, [threadId, open]);
  return null;
}
