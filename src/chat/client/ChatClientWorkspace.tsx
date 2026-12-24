import { useEffect, useRef, useState } from "react";
import { createStore, useStore } from "zustand";
import { answerClientGate } from "@/engine/clientGate";
import { connected } from "@/engine/sessions";
import { chatClientOpen } from "@/ipc/chatClient";
import { useMessages } from "@/i18n";
import { splitStore, useSplitDragging } from "@/lib/split";
import { useLaneOccupied } from "@/shell/lane";
import { FLOAT_INSET, LANE_TOP, workArea } from "@/shell/layout";
import { loadScene } from "@/canvas/sceneCache";
import { nodeNameOf, terminalOf, useNodes } from "@/store/nodes";
import { isCanvas, useWorkspaces } from "@/store/workspaces";
import { Busy } from "../Busy";
import { ChatWorkspace } from "../ChatWorkspace";
import { UnlessDamaged } from "../Damaged";
import { chatMessages } from "../messages";
import { ChatDock } from "../terminal/ChatDock";
import { useDock } from "../terminal/dock";
import { connectClient, pathOfThread, tellClient } from "./bridge";
import { keptFolds, layoutHash, widthsOf } from "./layout";
import { FramedBrowser } from "./FramedBrowser";

/** The page of the client and the engine's environment id, once known; "off" when no client was built. */
interface ClientState {
  page: { url: string; environmentId: string } | "off" | null;
  error: string | null;
}

export const chatClientStore = createStore<ClientState>()(() => ({ page: null, error: null }));

/** The engine's own id, which the client's routes name a thread by (`/<environmentId>/<threadId>`). */
async function environmentId(): Promise<string> {
  const { url } = await connected();
  if (!url) throw new Error("The engine's address is unknown");
  const answer = await fetch(`${url}/.well-known/t3/environment`);
  const described = (await answer.json()) as { environmentId?: unknown };
  if (typeof described.environmentId !== "string") throw new Error("The engine did not say its id");
  return described.environmentId;
}

let opening: Promise<void> | undefined;

/** Starts the proxy once, and answers its gate from then on. */
export function openChatClient(): Promise<void> {
  opening ??= (async () => {
    try {
      // The engine first: the proxy's session is issued on the one that runs.
      const [envId] = await Promise.all([environmentId(), answerClientGate()]);
      const info = await chatClientOpen();
      if (!info.available) console.warn("this build has no T3 client (node t3/build.mjs): the old Chat view is shown in its place");
      chatClientStore.setState({ page: info.available ? { url: info.url, environmentId: envId } : "off", error: null });
    } catch (error) {
      opening = undefined;
      chatClientStore.setState({ error: error instanceof Error ? error.message : String(error) });
    }
  })();
  return opening;
}

/** The address of thread `threadId` on the page: the secret's query is traded for a cookie, the path kept. */
export function pageOf(url: string, environmentId: string, threadId: string | undefined): string {
  const page = new URL(url);
  if (threadId) page.pathname = `/${encodeURIComponent(environmentId)}/${encodeURIComponent(threadId)}`;
  // The widths the person gave T3's columns, for the page to write into its storage before T3 reads it (`./layout.ts`).
  const sizes = splitStore.getState().sizes;
  page.hash = layoutHash(widthsOf(sizes), keptFolds());
  return page.toString();
}

/**
 * The Chat view as T3 Code's own client, framed over the work area as the own view is: the canvas stays mounted and
 * unseen under it. Its src is set once: a later chat is shown by its router (`./show.ts`), not by a reload.
 */
export function ChatClientWorkspace({ nodeId }: { nodeId: string | null }) {
  const page = useStore(chatClientStore, (s) => s.page);
  const error = useStore(chatClientStore, (s) => s.error);
  const threadId = useNodes((s) => (nodeId === null ? undefined : terminalOf(s.nodes[nodeId])?.engine?.threadId));
  const folder = useNodes((s) => (nodeId === null ? undefined : terminalOf(s.nodes[nodeId])?.cwd));
  const name = useNodes((s) => (nodeId === null ? "" : (nodeNameOf(s.nodes[nodeId]) ?? "")));
  // The client's terminal drawer opens dummyPlane's own terminals here, under the page (`./bridge.ts`).
  const dock = useDock((s) => s.open);
  // While one of the app's own edges (the terminals') is dragged, the page under the pointer does not take it.
  const dragging = useSplitDragging();
  const place = workArea(useLaneOccupied());
  const t = useMessages(chatMessages).link;
  useEffect(() => void openChatClient(), []);
  // The client lists the cards of every canvas of the project, as the own list does: those not opened yet are read too.
  const workspaces = useWorkspaces((s) => s.workspaces);
  useEffect(() => {
    for (const workspace of workspaces.filter(isCanvas)) loadScene(workspace.id).catch((error: unknown) => console.warn("a canvas could not be read", error));
  }, [workspaces]);
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (src === null && page && page !== "off") setSrc(pageOf(page.url, page.environmentId, threadId));
  }, [page, src, threadId]);
  // The page and the app, tied: a later chat is shown by the client's router, not by a reload.
  const iframe = useRef<HTMLIFrameElement>(null);
  // Once the page has drawn, its own opaque ground covers the pane: the pane's blur, unseen, is dropped then, as it would
  // be drawn again on every frame the page moves (index.css, [data-page-shown]).
  const [pageShown, setPageShown] = useState(false);
  useEffect(() => {
    if (!src || !iframe.current || !page || page === "off") return;
    return connectClient(iframe.current, src, page.environmentId);
  }, [src, page]);
  useEffect(() => {
    if (src && threadId && page && page !== "off") tellClient({ dp: "open", path: pathOfThread(page.environmentId, threadId) });
  }, [src, threadId, page]);
  // No client built: the own view, as if the switch were off.
  if (page === "off") return <ChatWorkspace nodeId={nodeId} />;
  return (
    <div className="absolute inset-0 z-20 flex" style={{ paddingTop: LANE_TOP, paddingBottom: FLOAT_INSET, paddingLeft: FLOAT_INSET, paddingRight: place.right }}>
      <section data-chat-view="" data-chat-client="" data-page-shown={src && pageShown ? "" : undefined} className="dp-glass-strong relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl">
        <UnlessDamaged>
          {src ? (
            <iframe ref={iframe} title="Chat" src={src} className={`min-h-0 w-full flex-1 border-0 ${dragging ? "pointer-events-none" : ""}`} allow="clipboard-read; clipboard-write" referrerPolicy="no-referrer" onLoad={() => setPageShown(true)} />
          ) : (
            <Busy text={error ?? t.connecting} />
          )}
          {/* The app's own browser over T3's right panel. The frame is the section's first child, at its top left, so the
              frame's coordinates are the section's (`./FramedBrowser.tsx`). */}
          {src && <FramedBrowser />}
          {dock && nodeId && folder && <ChatDock chatId={nodeId} name={name} folder={folder} />}
        </UnlessDamaged>
      </section>
    </div>
  );
}
