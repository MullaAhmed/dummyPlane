import { useCallback, useEffect, useRef, useState } from "react";
import { InlineProblem } from "@/components/InlineProblem";
import { cn } from "@/lib/utils";
import { engineId } from "./engineId";
import { followerMessages } from "./messages";
import { go, useRoute } from "./route";

/**
 * The chats: the very page this browser had before, from this same address, over the gate that judges what a browser may do
 * there. Kept once opened, so that going to the canvas and back loses no draft; its chat follows the address, and the
 * address its chat.
 */
export function Chats({ shown, fits }: { shown: boolean; fits: boolean }) {
  const threadId = useRoute((route) => (route.page === "chats" ? route.threadId : null));
  // Shown for want of room, the address stays the canvas's: back on a larger screen, so is the page.
  const here = useRoute((route) => route.page === "chats");
  const frame = useRef<HTMLIFrameElement>(null);
  const [opened, setOpened] = useState(shown);
  const [engine, setEngine] = useState<{ id: string } | { error: unknown } | null>(null);
  const [loaded, setLoaded] = useState(false);
  const first = useRef(threadId);
  if (shown && !opened) {
    first.current = threadId;
    setOpened(true);
  }
  const read = useCallback(() => {
    setEngine(null);
    engineId().then(
      (id) => setEngine({ id }),
      (error: unknown) => setEngine({ error }),
    );
  }, []);
  useEffect(() => {
    if (opened) read();
  }, [opened, read]);

  const id = engine && "id" in engine ? engine.id : null;
  const pathOf = (thread: string | null) => (id && thread ? `/${encodeURIComponent(id)}/${encodeURIComponent(thread)}` : "/");

  // A chat asked for from the canvas, once the page is there: its router hears a step back or forward.
  useEffect(() => {
    const inside = frame.current?.contentWindow;
    if (!inside || !loaded || !id || !shown || !threadId) return;
    const path = pathOf(threadId);
    if (inside.location.pathname === path) return;
    inside.history.pushState(inside.history.state, "", path);
    inside.dispatchEvent(new PopStateEvent("popstate", { state: inside.history.state }));
    // Only when another one is asked for here: one picked in the page itself is on its way to the address.
  }, [threadId, id, shown, loaded]);

  // The chat picked in the page's own list is in this address too: a reload comes back to it.
  useEffect(() => {
    if (!here || !id) return;
    const timer = setInterval(() => {
      const [, environment, thread] = frame.current?.contentWindow?.location.pathname.split("/") ?? [];
      if (thread && environment === encodeURIComponent(id) && decodeURIComponent(thread) !== threadId) go({ page: "chats", threadId: decodeURIComponent(thread) }, { replace: true });
    }, 500);
    return () => clearInterval(timer);
  }, [here, id, threadId]);

  if (!opened) return null;
  return (
    // Hidden, never taken down. Not `display: none`: the page inside would lay itself out anew for no width.
    // Under the bar it stands as the other pages do (`Page.tsx`), a pane of its own on the background; the page inside
    // draws that background where this window draws it (`t3/ground.ts`). With no room for the bar it has the screen.
    <div className={cn("absolute", fits ? "inset-x-3 top-[58px] bottom-3 overflow-hidden rounded-xl dp-glass-strong" : "inset-0", !shown && "invisible")} inert={!shown}>
      {engine && "error" in engine ? (
        <InlineProblem place="pane" title={followerMessages.chats.failed} error={engine.error} action={{ label: followerMessages.states.retry, onClick: read }} />
      ) : (
        id && <iframe ref={frame} title={followerMessages.pages.chats} src={pathOf(first.current)} onLoad={() => setLoaded(true)} allow="clipboard-write" className="size-full border-0" />
      )}
    </div>
  );
}
