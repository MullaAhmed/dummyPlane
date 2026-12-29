/*
 * The app's own browser laid over the page's right panel, where the framed client's slot is (`./framedBrowserStore.ts`): its tabs,
 * its address bar and the native view, in the chat's own tabs. Nothing when the built-in browser is off, the slot is
 * hidden, or the thread has no card.
 */
import { useStore } from "zustand";
import { useNativeBackend } from "@/engine/browser/backend";
import { terminalOf, useNodes } from "@/store/nodes";
import { ChatBrowser } from "../beside/browser/ChatBrowser";
import { focusClientField } from "./bridge";
import { clipOf, framedBrowserStore } from "./framedBrowserStore";

export function FramedBrowser() {
  const native = useNativeBackend();
  const wish = useStore(framedBrowserStore, (s) => s.wish);
  const nodeId = useNodes((s) => {
    if (!wish) return undefined;
    return Object.entries(s.nodes).find(([id, record]) => !s.isClosed(id) && terminalOf(record)?.engine?.threadId === wish.threadId)?.[0];
  });
  if (native !== true || !wish?.visible || !nodeId) return null;
  const { x, y, width, height } = wish.rect;
  return (
    <div data-framed-browser="" className="absolute flex flex-col overflow-hidden bg-dp-field" style={{ left: x, top: y, width, height, clipPath: clipOf(wish) }}>
      <ChatBrowser nodeId={nodeId} place="pane" covered={wish.covered} onPicked={focusClientField} />
    </div>
  );
}
