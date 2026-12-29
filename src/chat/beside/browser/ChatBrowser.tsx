/*
 * The browser of one chat, the same beside the chat and in its node on the canvas: whether agents may use it, its
 * tabs, the way to a page and the picture of the one shown. What the person looks at stays theirs: a tab an agent
 * opens or asks to have seen is marked, never put in front of them.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { useStore } from "zustand";
import { routeThreadLink } from "@/links/route";
import { AGENTS } from "@/agents/catalog";
import { useCanvas } from "@/canvas/canvasStore";
import { EmptyState } from "@/components/EmptyState";
import { InlineProblem } from "@/components/InlineProblem";
import { Button } from "@/components/ui/button";
import type { Size, ViewportSetting } from "@/engine/browser/devices";
import { useNativeBackend } from "@/engine/browser/backend";
import { followBrowser, type Browser } from "@/engine/browser/live";
import { followNativeBrowser, forgetNativeClosed, frameSilentIn, inAgentsProfile, inLockedTab, lockLeftIn, nativeClosedStore, nativeProxyStore, popupsDroppedOf, type NativeBrowser } from "@/engine/browser/native";
import { moveEngineTabs, previewOffers, takeOffer } from "@/engine/browser/nativeRoutes";
import { nativeOpen, nativeOpenShown } from "@/ipc/nativeBrowser";
import { ZOOM_EPS } from "@/engine/browser/nativeSwap";
import { tabSleep } from "@/engine/browser/sleep";
import type { PreviewStreamInput } from "@/engine/browser/stream";
import { noTabs, shownTabs, tabsToShow, tabToOpen, type BrowserTab, type ThreadTabs } from "@/engine/browser/tabs";
import { engineLink } from "@/engine/link";
import { useMessages } from "@/i18n";
import { logError } from "@/lib/errorToast";
import { terminalOf, useNodes } from "@/store/nodes";
import { AgentAccessLine } from "./AgentAccess";
import { TabStrip, Toolbar } from "./Bars";
import { browserMessages } from "./messages";
import { Picture, type Hand } from "./Picture";
import { NativeView } from "./NativeView";
import { notNowOf, usePicking, type NotNow } from "./picking";
import { useEngineLink, useProjectFolder } from "./useEngine";

/** The tab each chat was last looked at in: the pane closed and opened again shows it. */
const lastPicked = new Map<string, string>();

/**
 * A chat's tabs, and those an agent asked to have seen: followed from the app's own browser (`native`, Windows) or from
 * the engine's. `native` null: not known yet, nothing is followed.
 */
function useTabs(threadId: string | undefined, native: boolean | null, folder: string | null) {
  const [state, setState] = useState<ThreadTabs>(noTabs);
  const [wanted, setWanted] = useState<ReadonlySet<string>>(new Set());
  const browser = useRef<Browser | NativeBrowser | null>(null);
  useEffect(() => {
    if (!threadId || native === null || (native && folder === null)) return;
    let before = noTabs;
    const onState = (next: ThreadTabs) => {
      const asked = tabsToShow(before, next, true);
      before = next;
      if (asked.length > 0) setWanted((was) => new Set([...was, ...asked]));
      setState(next);
    };
    const followed = native ? followNativeBrowser(threadId, folder!, onState) : followBrowser(threadId, onState);
    browser.current = followed;
    return () => {
      followed.stop();
      browser.current = null;
      setState(noTabs);
      setWanted(new Set());
    };
  }, [threadId, native, folder]);
  return { state, browser, wanted, seen: (tabId: string) => setWanted((was) => (was.has(tabId) ? new Set([...was].filter((id) => id !== tabId)) : was)) };
}

/** A project's name, from its folder: the last part of it. */
const projectName = (folder: string | null | undefined): string => (folder ?? "").replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";

/** A chat's tabs put to sleep, as tabs of its strip: named and placed as they were. */
function useAsleep(threadId: string | undefined, state: ThreadTabs): BrowserTab[] {
  const all = useSyncExternalStore(tabSleep.subscribe, tabSleep.all);
  return useMemo(
    () =>
      all
        .filter((tab) => tab.threadId === threadId && !state.tabs[tab.tabId])
        .map((tab) => ({ threadId: tab.threadId, tabId: tab.tabId, navStatus: { _tag: "Success", url: tab.url, title: tab.title }, canGoBack: false, canGoForward: false, viewport: tab.viewport, profileId: tab.profileId, runtime: "server", updatedAt: "" })),
    [all, threadId, state.tabs],
  );
}

/** Whether an element is in sight: the window shown, and the element not scrolled or panned away. */
function useOnScreen(ref: RefObject<HTMLElement | null>): boolean {
  const [shown, setShown] = useState(() => document.visibilityState !== "hidden");
  const [inView, setInView] = useState(true);
  useEffect(() => {
    const read = () => setShown(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", read);
    const observer = new IntersectionObserver((entries) => setInView(entries[entries.length - 1].isIntersecting));
    if (ref.current) observer.observe(ref.current);
    return () => {
      document.removeEventListener("visibilitychange", read);
      observer.disconnect();
    };
  }, []);
  return shown && inView;
}

export function ChatBrowser({
  nodeId,
  place,
  inSight = true,
  zoom = 1,
  cover,
  covered = false,
  onTab,
  onPicked,
}: {
  /** The chat's card. */
  nodeId: string;
  place: "pane" | "node";
  /** What the caller knows of its own being seen: a node's canvas covered, or too far to read. */
  inSight?: boolean;
  zoom?: number;
  /** Stands in the bars' place, over the last picture: a node too far to read names its page there. */
  cover?: ReactNode;
  /** Something the app cannot see lies over the page (the page's menus, in the framed client): its picture shows. */
  covered?: boolean;
  /** The tab on screen, for a frame that names it. */
  onTab?: (tab: BrowserTab | null) => void;
  /** Something was picked in the page and is in the message field: where the keyboard goes, the card's field when not said. */
  onPicked?: () => void;
}) {
  const t = useMessages(browserMessages);
  const payload = useNodes((s) => terminalOf(s.nodes[nodeId]));
  const threadId = payload?.engine?.threadId;
  const agent = payload ? payload.name || AGENTS[payload.agent].label : "";
  const link = useEngineLink();
  const root = useRef<HTMLDivElement>(null);
  const onScreen = useOnScreen(root);
  const native = useNativeBackend();
  const projectFolder = useProjectFolder(payload?.cwd);
  const { state, browser, wanted, seen } = useTabs(threadId, native, native ? projectFolder : null);
  const guardUp = useStore(nativeProxyStore, (s) => s.up);
  // The engine's tabs left from before the switch: closed, their addresses opened here (`nativeRoutes.ts`).
  useEffect(() => {
    const connection = engineLink.connection;
    if (native !== true || !threadId || !projectFolder || link.phase !== "connected" || !connection) return;
    moveEngineTabs(connection, threadId, projectFolder).catch((error: unknown) => console.warn("the engine's tabs were not moved to the built-in browser", error));
  }, [native, threadId, projectFolder, link.phase]);
  const guardPac = useStore(nativeProxyStore, (s) => s.up && s.reason === "pac");
  // A tab of this chat the app closed by itself, and why.
  const closedWhy = useStore(nativeClosedStore, (s) => (threadId ? s.byThread[threadId] : undefined));
  // An address the chat's page wished to open: loaded only when the person clicks.
  const offered = useStore(previewOffers, (s) => (threadId ? s.offers[threadId]?.at(-1) : undefined));
  const openOffer = (url: string) => {
    if (!threadId || !projectFolder) return;
    takeOffer(threadId, url);
    nativeOpen(threadId, projectFolder, url, false).catch((error: unknown) => logError("the page's address was not opened", error));
  };
  /** The page of a tab an agent works in, in a new tab of the person's: with their passkeys, print and payment. */
  const openUnlocked = (url: string | undefined) => {
    if (!threadId || !projectFolder) return;
    const page = url && url !== "about:blank" ? url : undefined;
    nativeOpenShown(threadId, projectFolder, page)
      .then((made) => pick(made.tabId))
      .catch((error: unknown) => logError("the page was not opened in a new tab", error));
  };

  const sleeping = useAsleep(threadId, state);
  const asleep = new Set(sleeping.map((tab) => tab.tabId));
  const tabs = [...shownTabs(state), ...sleeping];
  const [picked, setPicked] = useState<string | null>(() => (threadId ? (lastPicked.get(threadId) ?? null) : null));
  const current = tabs.find((tab) => tab.tabId === picked) ?? (state.listed ? tabToOpen(state, picked) : null);
  /** A tab a page opened, to look at once the engine tells of it. */
  const popup = useRef<string | null>(null);
  const [hand, setHand] = useState<Hand | null>(null);
  const [page, setPage] = useState<Size | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState<{ title: string; error: unknown } | null>(null);
  /** An address typed before the tab was the person's to send: it goes as soon as it is. */
  const pending = useRef<string | null>(null);

  const pick = (tabId: string) => {
    if (threadId) lastPicked.set(threadId, tabId);
    setPicked(tabId);
    setFailed(null);
    setPage(null);
    pending.current = null;
    seen(tabId);
  };
  useEffect(() => {
    if (popup.current && state.tabs[popup.current]) {
      const tabId = popup.current;
      popup.current = null;
      pick(tabId);
    } else if (current && current.tabId !== picked) pick(current.tabId);
  }, [state, current?.tabId]);
  useEffect(() => onTab?.(current), [current?.tabId, current?.navStatus.title, current?.navStatus.url]);
  // An upstream thread link the person follows in a page opens its thread in dummyPlane too, once per address; the agent's own
  // browsing opens nothing.
  const routed = useRef<string | null>(null);
  const shownUrl = current?.navStatus.url;
  useEffect(() => {
    if (!shownUrl || shownUrl === routed.current || (native ? current?.automationOwner !== undefined : hand?.controller !== "you")) return;
    if (routeThreadLink(shownUrl)) routed.current = shownUrl;
  }, [shownUrl]);

  useEffect(() => {
    if (hand?.controller !== "you" || !pending.current) return;
    if (hand.send({ type: "navigate", url: pending.current })) pending.current = null;
  }, [hand]);

  const failing = (title: string, act: (browser: Browser) => Promise<unknown>) => {
    const held = browser.current;
    if (!held) return;
    setFailed(null);
    act(held).catch((error: unknown) => {
      logError(title, error);
      setFailed({ title, error });
    });
  };
  const open = (url?: string) => failing(t.openFailed, async (held) => pick((await held.open(url ? { url } : {})).tabId));
  const close = (tabId: string) => {
    if (threadId) tabSleep.forget(threadId, tabId);
    if (!asleep.has(tabId)) failing(t.closeFailed, (held) => held.close(tabId));
  };
  const resize = (viewport: ViewportSetting) => current && failing(t.sizeFailed, (held) => held.resize(current.tabId, viewport));
  const send = (input: PreviewStreamInput) => hand?.send(input) ?? false;
  const goTo = (url: string) => {
    // An upstream thread link opens its thread in dummyPlane, not a page.
    if (routeThreadLink(url)) return;
    if (!current) return open(url);
    const held = browser.current as NativeBrowser | null;
    if (native && held) return failing(t.openFailed, () => held.navigate(current.tabId, url));
    if (!send({ type: "navigate", url })) pending.current = url;
  };
  /** Back, forward and reload: an input of the engine's picture, or a call on the built-in tab. */
  const history = (action: "back" | "forward" | "reload") => {
    const held = browser.current as NativeBrowser | null;
    if (native && held && current) return failing(t.openFailed, () => held.history(current.tabId, action));
    void send(action === "reload" ? { type: "reload" } : { type: "history", delta: action === "back" ? -1 : 1 });
  };

  // A tab asleep that is looked at wakes: opened again where it was, at its size.
  const sees = inSight && onScreen;
  const dozing = current !== null && asleep.has(current.tabId) ? current : null;
  const waking = useRef<string | null>(null);
  useEffect(() => {
    if (!dozing || !sees || !threadId || waking.current === dozing.tabId) return;
    waking.current = dozing.tabId;
    failing(t.openFailed, async (held) => {
      try {
        const woke = await held.open({ url: dozing.navStatus.url, viewport: dozing.viewport, ...(dozing.profileId ? { profileId: dozing.profileId } : {}) });
        tabSleep.forget(threadId, dozing.tabId);
        pick(woke.tabId);
      } finally {
        waking.current = null;
      }
    });
  }, [dozing?.tabId, sees, threadId]);

  // Locked only once the engine said who holds the tab: until then what is typed waits for it.
  const locked = !native && hand !== null && hand.controller !== null && (!hand.canOperate || hand.controller === "agent" || hand.controller === "another-viewer");
  const offline = link.phase === "blocked" || (link.phase === "waiting" && link.error !== null);
  const status = current?.navStatus;

  // Pointing at something in the page for the chat: the built-in browser alone, and never where an agent works.
  const [asks, setAsks] = useState(false);
  // On the canvas a page is live at 100 % alone (`NativeView`); `zoom` comes in steps.
  const atFull = useCanvas((s) => Math.abs(s.view.zoom - 1) < ZOOM_EPS);
  const picking = usePicking({
    nodeId,
    tabId: native && guardUp && sees && !cover && !dozing ? (current?.tabId ?? null) : null,
    onPicked,
    onFailed: (error) => {
      const why = notNowOf(error);
      if (!why) logError(t.pick.failed, error);
      setFailed(why ? { title: t.pick.why[why], error: undefined } : { title: t.pick.failed, error });
    },
  });
  const notNow = (): NotNow | null => {
    if (!current || dozing || status?._tag === "Idle" || status?._tag === "LoadFailed") return "noPage";
    if (!guardUp) return "guard";
    if (current.automationOwner !== undefined || inAgentsProfile(current.tabId) || inLockedTab(current.tabId)) return "agent";
    if (frameSilentIn(current.tabId) || lockLeftIn(current.tabId)) return "reload";
    if (asks) return "asks";
    return place === "node" && !atFull ? "zoom" : null;
  };
  const why = notNow();

  const bars = cover ? "hidden" : "contents";

  return (
    <div ref={root} data-browser={place} className="flex min-h-0 min-w-0 flex-1 flex-col">
      {cover}
      <div className={bars}>{payload && <AgentAccessLine cwd={payload.cwd} />}</div>
      {offline && <InlineProblem place="band" title={t.offline} error={link.phase === "waiting" || link.phase === "blocked" ? link.error : undefined} action={{ label: t.retry, onClick: () => engineLink.retryNow() }} />}
      {/* An address the chat's page wished to open: loaded in the person's profile only on their click. */}
      {native && offered && <InlineProblem place="band" tone="warning" role="status" title={t.native.offer(offered)} action={{ label: t.native.openOffer, onClick: () => openOffer(offered) }} />}
      {!state.listed ? (
        !offline && <EmptyState grace>{link.phase === "connected" ? t.opening : t.connecting}</EmptyState>
      ) : (
        <>
          <div className={bars}>
            {/* With no tab, the pane's own "New tab" is the one way: the strip would say it twice. */}
            {tabs.length > 0 && <TabStrip tabs={tabs} current={current?.tabId ?? null} wanted={wanted} asleep={asleep} onPick={pick} onClose={close} onNew={() => open()} />}
            <Toolbar
              key={current?.tabId ?? ""}
              tab={current}
              locked={locked}
              page={page}
              onAddress={goTo}
              onHistory={(delta) => history(delta < 0 ? "back" : "forward")}
              onReload={() => history("reload")}
              onViewport={resize}
              pick={
                native === true
                  ? {
                      on: picking.tabId !== null,
                      why: why && t.pick.why[why],
                      toggle: () => {
                        setFailed(null);
                        picking.toggle();
                      },
                    }
                  : undefined
              }
            />
          </div>
          {failed && <InlineProblem place="band" title={failed.title} error={failed.error} />}
          {native && !guardUp && <InlineProblem place="band" tone="warning" title={t.native.guardStopped} />}
          {native && guardPac && <InlineProblem place="band" tone="warning" title={t.native.guardPac} />}
          {/* The agents' own browser: what the person signs in to here, agents use. */}
          {native && current && inAgentsProfile(current.tabId) && <InlineProblem place="band" tone="warning" role="status" title={t.native.agentsProfile} />}
          {/* An agent works in this tab: its passkeys, print and payment are kept out, and pop-ups open as tabs of their
              own. On the person's own tab, a new tab of theirs at the same page has them; an agent's tab offers none, as
              its address is the agent's and a new tab of the person's holds their sign-ins. */}
          {native && current && inLockedTab(current.tabId) && (
            <InlineProblem
              place="band"
              tone="info"
              role="status"
              title={t.native.locked}
              action={current.automationOwner === undefined && !inAgentsProfile(current.tabId) ? { label: t.native.openUnlocked, onClick: () => openUnlocked(current.navStatus.url) } : undefined}
            />
          )}
          {native && current && frameSilentIn(current.tabId) && (
            <InlineProblem place="band" tone="info" role="status" title={t.native.frameSilent} action={{ label: t.native.lockLeftReload, onClick: () => history("reload") }} />
          )}
          {native && current && lockLeftIn(current.tabId) && (
            <InlineProblem place="band" tone="info" role="status" title={t.native.lockLeft} action={{ label: t.native.lockLeftReload, onClick: () => history("reload") }} />
          )}
          {native && current && popupsDroppedOf(current.tabId) > 0 && <InlineProblem place="band" tone="info" role="status" title={t.native.popupsDropped(popupsDroppedOf(current.tabId))} />}
          {native && closedWhy && threadId && (
            <InlineProblem
              place="band"
              tone="warning"
              role="status"
              title={{ lockGone: t.native.closedLockGone, pageFailed: t.native.closedPageFailed, frameHeld: t.native.closedFrameHeld }[closedWhy]}
              action={{ label: t.native.closedSeen, onClick: () => forgetNativeClosed(threadId) }}
            />
          )}
          {dozing ? (
            <div role="status" data-tab-asleep="" className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1 p-6 text-center">
              <p className="text-(length:--text-ui) text-dp-text">{sees ? t.waking : t.asleep}</p>
              {!sees && <p className="text-xs text-dp-text-2">{t.asleepWhy}</p>}
            </div>
          ) : current && threadId && native && !guardUp ? (
            // Fail closed, and seen: the view is put away (it would show only its own error page) until the guard is back.
            <div role="status" data-guard-down="" className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1 p-6 text-center">
              <p className="text-(length:--text-ui) text-dp-text-2">{t.native.guardRestarting}</p>
            </div>
          ) : current && threadId && native ? (
            <NativeView key={`${threadId}:${current.tabId}`} tab={current} place={place} visible={inSight && onScreen} covered={covered} picking={picking.tabId === current.tabId} onAsks={setAsks} chat={agent} project={projectName(projectFolder)} />
          ) : current && threadId ? (
            <Picture
              key={`${threadId}:${current.tabId}:${attempt}`}
              threadId={threadId}
              tabId={current.tabId}
              url={status?.url}
              title={status?.title}
              sleepable={!current.automationOwner}
              profileId={current.profileId}
              failedToLoad={status?._tag === "LoadFailed" ? (status.description ?? "") : undefined}
              blank={status?._tag === "Idle"}
              viewport={current.viewport}
              visible={inSight && onScreen}
              zoom={zoom}
              agent={agent}
              place={place}
              onHand={setHand}
              onPageSize={setPage}
              onPopup={(tabId) => {
                popup.current = tabId;
                if (state.tabs[tabId]) pick(tabId);
              }}
              onRetry={() => setAttempt((count) => count + 1)}
            />
          ) : (
            <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6">
              <p className="text-(length:--text-ui) text-dp-text-2">{t.noTab}</p>
              <Button type="button" size="sm" onClick={() => open()}>
                {t.newTab}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
