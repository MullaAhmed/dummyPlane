import { useEffect, useRef, useState } from "react";
import { createStore, useStore } from "zustand";
import { answerClientGate } from "@/engine/clientGate";
import { keepOpenProject } from "@/engine/openProject";
import { damagedOf } from "@/engine/damaged";
import { engineGetting } from "@/engine/getting";
import { engineLink } from "@/engine/link";
import { engineTrouble, retryEngine } from "@/engine/trouble";
import { chatClientOpen } from "@/ipc/chatClient";
import { InlineProblem } from "@/components/InlineProblem";
import { messages, useMessages } from "@/i18n";
import { logError, toastError } from "@/lib/errorToast";
import { splitStore, useSplitDragging } from "@/lib/split";
import { useWindowWidth } from "@/shell/lane";
import { DOCK_RIGHT } from "@/shell/layout";
import { loadScene } from "@/canvas/sceneCache";
import { readEveryProject } from "@/engine/cardsAnywhere";
import { nodeNameOf, terminalOf, useNodes } from "@/store/nodes";
import { isCanvas, useWorkspaces } from "@/store/workspaces";
import { Busy } from "../Busy";
import { ChatLinkPane, LinkBand } from "../ChatLinkPane";
import { ChatWorkspace } from "../ChatWorkspace";
import { UnlessDamaged } from "../Damaged";
import { useChatView } from "../chatViewStore";
import { chatMessages } from "../messages";
import { ChatDock } from "../terminal/ChatDock";
import { useDock } from "../terminal/dock";
import { ChatSide } from "../side/ChatSide";
import { AroundInPage } from "./Around";
import { useSide } from "../side/sideStore";
import { useListKey } from "../useListKey";
import { clientTiedStore, connectClient, nodeOnPage, pageThreadStore, pathOfThread, tellClient } from "./bridge";
import { keptFolds, keptSidebarHidden, layoutHash, widthsOf } from "./layout";
import { pageStartSettings } from "@/settings/chatSettings";
import { placeFor } from "./place";
import { FramedBrowser } from "./FramedBrowser";
import { FramedGuard } from "./FramedGuard";
import { useToastsTold } from "./toasts";

/** The page of the client and the engine's environment id, once known; "off" when no client was built. */
interface ClientState {
  page: { url: string; environmentId: string } | "off" | null;
  error: string | null;
}

export const chatClientStore = createStore<ClientState>()(() => ({ page: null, error: null }));

/** How long the engine, reached already, has to say its id. */
const ID_MS = 10_000;

/** The engine's own id, which the client's routes name a thread by (`/<environmentId>/<threadId>`). */
async function environmentId(): Promise<string> {
  const url = engineLink.connection?.url;
  if (!url) throw new Error("The engine's address is unknown");
  const answer = await fetch(`${url}/.well-known/t3/environment`, { signal: AbortSignal.timeout(ID_MS) });
  const described = (await answer.json()) as { environmentId?: unknown };
  if (typeof described.environmentId !== "string") throw new Error("The engine did not say its id");
  return described.environmentId;
}

/** The connection the page was opened on, or is being: each new one opens it anew. */
let openedOn = 0;

/**
 * Starts the proxy, or gives the one that runs its session on the engine of this connection: an engine started again listens
 * on another port, and the page would call the old one for ever. Then the page is told to come back at once.
 */
async function openOn(generation: number): Promise<void> {
  if (openedOn === generation || chatClientStore.getState().page === "off") return;
  openedOn = generation;
  try {
    // The engine first: the proxy's session is issued on the one that runs.
    const [envId] = await Promise.all([environmentId(), answerClientGate()]);
    const info = await chatClientOpen();
    if (openedOn !== generation) return;
    // Said on screen: the old view in its place looks like a fault of the app (the user met it once, unsaid).
    if (!info.available) {
      const t = messages(chatMessages).clientMissing;
      toastError(t.title, { next: t.next });
    }
    const { page } = chatClientStore.getState();
    // The same page keeps its place: a new object would tie its frame again.
    const same = page && page !== "off" && page.url === info.url && page.environmentId === envId;
    chatClientStore.setState({ page: !info.available ? "off" : same ? page : { url: info.url, environmentId: envId }, error: null });
    if (same) tellClient({ dp: "engine", said: false, back: true });
  } catch (error) {
    if (openedOn !== generation) return;
    openedOn = 0;
    // Lost meanwhile: the link says so, and the next connection opens it.
    if (engineLink.link.phase !== "connected") return;
    logError(messages(chatMessages).clientFailed.title, error);
    chatClientStore.setState({ error: error instanceof Error ? error.message : String(error) });
  }
}

const hearLink = () => {
  const { link } = engineLink;
  if (link.phase === "connected") return void openOn(link.generation);
  // Its answer is the link's to give now.
  chatClientStore.setState({ error: null });
  // The chats' database stops the engine: that pane takes the page's place (`UnlessDamaged`), and the page is opened anew after.
  if (link.phase === "blocked" && damagedOf(link.error) && chatClientStore.getState().page !== "off") chatClientStore.setState({ page: null });
};
let following = false;

/** Opens the page once the engine is reached, and again on each engine after it; answers its gate from then on. */
export function openChatClient(): void {
  if (!following) engineLink.onChange(hearLink);
  following = true;
  engineLink.want();
  hearLink();
}

/** Try again: the engine when it is what failed, else the page alone. */
function retryChatClient() {
  chatClientStore.setState({ error: null });
  if (engineLink.link.phase === "connected") hearLink();
  else retryEngine();
}

/** The address of thread `threadId` on the page: the secret's query is traded for a cookie, the path kept. */
export function pageOf(url: string, environmentId: string, threadId: string | undefined, place?: string): string {
  const page = new URL(url);
  if (threadId) page.pathname = `/${encodeURIComponent(environmentId)}/${encodeURIComponent(threadId)}`;
  // Where the page was left, already written as an address.
  // Never its settings: those are dummyPlane's own in this window.
  if (place && !place.startsWith("/settings")) page.pathname = place;
  // The widths the person gave the page's columns and how they set the page up, for the page to write into its storage before the page reads it (`./layout.ts`).
  const sizes = splitStore.getState().sizes;
  page.hash = layoutHash(widthsOf(sizes), keptFolds(), keptSidebarHidden(), pageStartSettings());
  return page.toString();
}

/** Ctrl+B for the client, the keyboard in the app's own frame round it. Its own component: the own view has its own. */
function SidebarKey() {
  useListKey(() => tellClient({ dp: "sidebar" }));
  return null;
}

/** What the chat page keeps beside the panel: under it, its sidebar would leave its columns for a sheet over them. */
const PAGE_LEAST = 780;

/**
 * The Chat view as the chat engine's own client, framed over the work area as the own view is: the canvas stays mounted and
 * unseen under it. Its src is set once: a later chat is shown by its router (`./show.ts`), not by a reload.
 */
export function ChatClientWorkspace({ nodeId }: { nodeId: string | null }) {
  const page = useStore(chatClientStore, (s) => s.page);
  const error = useStore(chatClientStore, (s) => s.error);
  const asked = useChatView((s) => s.asked);
  const again = useChatView((s) => s.again);
  const lone = useChatView((s) => s.thread);
  const screen = useChatView((s) => s.screen);
  const carded = useNodes((s) => (nodeId === null ? undefined : terminalOf(s.nodes[nodeId])?.engine?.threadId));
  const threadId = lone ?? carded;
  const folder = useNodes((s) => (nodeId === null ? undefined : terminalOf(s.nodes[nodeId])?.cwd));
  const name = useNodes((s) => (nodeId === null ? "" : (nodeNameOf(s.nodes[nodeId]) ?? "")));
  // The client's terminal drawer opens dummyPlane's own terminals here, under the page (`./bridge.ts`).
  const dock = useDock((s) => s.open);
  // What stands around the agent is that of the thread on the page's screen, which may be no chat's (a new one, before
  // its first message).
  const pageThread = useStore(pageThreadStore, (s) => s.threadId);
  const around = useNodes(() => (pageThread === undefined ? nodeId : nodeOnPage(pageThread)));
  // While one of the app's own edges (the terminals') is dragged, the page under the pointer does not take it.
  const dragging = useSplitDragging();
  const t = useMessages(chatMessages);
  const side = useSide(useWindowWidth() - DOCK_RIGHT, PAGE_LEAST);
  useEffect(openChatClient, []);
  const { failed, trying } = useStore(engineTrouble);
  const getting = useStore(engineGetting, (s) => s.now);
  // The page lists the engine's projects: the open one is among them before its first chat.
  useEffect(keepOpenProject, []);
  // The client lists the cards of every canvas of the project, as the own list does: those not opened yet are read too.
  // Of the other projects, their agents' rows alone.
  useEffect(() => void readEveryProject().catch((error: unknown) => console.warn("a project could not be read", error)), []);
  const workspaces = useWorkspaces((s) => s.workspaces);
  useEffect(() => {
    for (const workspace of workspaces.filter(isCanvas)) loadScene(workspace.id).catch((error: unknown) => console.warn("a canvas could not be read", error));
  }, [workspaces]);
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (src === null && page && page !== "off") setSrc(pageOf(page.url, page.environmentId, threadId, screen ?? (again ? placeFor(page.environmentId, threadId) : undefined)));
  }, [page, src, threadId, again, screen]);
  // The page and the app, tied: a later chat is shown by the client's router, not by a reload.
  const iframe = useRef<HTMLIFrameElement>(null);
  useToastsTold(() => iframe.current);
  // Once the page has drawn, its own opaque ground covers the pane: the pane's blur, unseen, is dropped then, as it would
  // be drawn again on every frame the page moves (index.css, [data-page-shown]).
  const told = useRef<string | undefined>(undefined);
  /** The ask whose screen the page was sent to. */
  const sent = useRef(0);
  const [pageShown, setPageShown] = useState(false);
  const tied = useStore(clientTiedStore, (s) => s.tied);
  useEffect(() => {
    if (!src || !iframe.current || !page || page === "off") return;
    return connectClient(iframe.current, src, page.environmentId);
  }, [src, page]);
  useEffect(() => {
    // A screen of the page's own is gone to once, when asked for: what the person opens there after stays.
    if (screen !== null) {
      told.current = undefined;
      if (sent.current === asked || !src || !page || page === "off") return;
      sent.current = asked;
      return tellClient({ dp: "open", path: screen });
    }
    const same = told.current === threadId;
    told.current = threadId;
    // Opened again before it was gone, with nothing asked for: the page stays where it is.
    if (again && same) return;
    if (src && threadId && page && page !== "off") tellClient({ dp: "open", path: pathOfThread(page.environmentId, threadId) });
    // `asked`: the chat shown last, asked for again, while the page is on one of its own screens.
  }, [src, threadId, page, asked, again, screen]);
  // The page went for good (`hearLink`): the next one starts from its address.
  useEffect(() => {
    if (page === null) setSrc(null);
  }, [page]);
  // The band over the page says it: the page's own, over its field, would say it twice.
  const bandShown = src !== null && (failed !== null || trying || error !== null);
  useEffect(() => {
    if (tied) tellClient({ dp: "engine", said: bandShown });
  }, [tied, bandShown]);
  // No client built: the own view, as if the switch were off.
  if (page === "off") return <ChatWorkspace nodeId={nodeId} />;
  return (
    // The columns of the docked frame (ProjectView, `[data-chat-frame]`): the page, the page's own layout whole, and beside it
    // the app's panel of what stands around the agent. No bar of the app's over the page: its controls stand in the page's
    // own header (`./Around.tsx`).
    <div className="flex h-full w-full min-w-0">
      <section data-chat-view="" data-chat-client="" data-page-shown={src && pageShown && tied ? "" : undefined} className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <UnlessDamaged>
          <SidebarKey />
          <AroundInPage nodeId={around} threadId={pageThread ?? null} side={side} />
          {bandShown && (error !== null ? <InlineProblem place="band" title={t.clientFailed.title} next={t.clientFailed.next} error={error} action={{ label: t.link.retry, onClick: retryChatClient }} /> : <LinkBand link={failed ?? { state: "connecting" }} trying={trying} retry={retryChatClient} />)}
          {src ? (
            // The app's own browser lies over the page's right panel, placed in the frame's own coordinates: the two share a box
            // that holds nothing else, whatever stands over the page (`./FramedBrowser.tsx`).
            <div data-client-frame="" className="relative flex min-h-0 w-full flex-1 flex-col">
              {/* Until the page is tied it draws the page's own start (a black page): the frame's ground stands there, and the page comes in on it. */}
              {!tied && (
                <div className="absolute inset-0 flex">
                  <Busy text={t.link.connecting} />
                </div>
              )}
              <iframe ref={iframe} title="Chat" src={src} className={`min-h-0 w-full flex-1 border-0 transition-opacity duration-(--dp-dur-fast) ease-(--dp-ease-out) motion-reduce:transition-none ${tied ? "" : "opacity-0"} ${dragging ? "pointer-events-none" : ""}`} allow="clipboard-read; clipboard-write" referrerPolicy="no-referrer" onLoad={() => setPageShown(true)} />
              <FramedBrowser />
              <FramedGuard />
            </div>
          ) : error !== null ? (
            <InlineProblem title={t.clientFailed.title} next={t.clientFailed.next} error={error} action={{ label: t.link.retry, onClick: retryChatClient, primary: true }} />
          ) : (
            // As the cards say it, and as soon.
            <ChatLinkPane link={failed && !trying ? failed : getting ? { state: "getting", ...getting } : { state: "connecting" }} retry={retryChatClient} close={() => undefined} />
          )}
          {dock && nodeId && folder && <ChatDock chatId={nodeId} name={name} folder={folder} />}
        </UnlessDamaged>
      </section>
      <ChatSide nodeId={around} side={side} />
    </div>
  );
}
