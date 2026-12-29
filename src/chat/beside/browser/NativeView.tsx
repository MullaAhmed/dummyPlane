/*
 * The page of a native tab (the built-in browser, Windows): a box the native WebView2 view is placed over, and under it
 * a canvas with the view's last picture. In the full Chat view the shown tab is live; on the canvas only when the person
 * clicked into it, the zoom is 100 % and nothing is drawn over it or moving; else the picture shows. The rules and the
 * order of a swap are in engine/browser/nativeSwap.ts.
 */
import { useEffect, useRef, useState } from "react";
import { canvasStore, useCanvas } from "@/canvas/canvasStore";
import { NODE_ID_ATTRIBUTE } from "@/canvas/liveControls";
import { hasNodeOver } from "@/canvas/topmost";
import { createSwap, coveredBy, insideWindow, OVERLAY_SELECTOR, pictureBox, snapRect, wantsLive, ZOOM_EPS, type Swap } from "@/engine/browser/nativeSwap";
import { nativeModeOf } from "@/engine/browser/native";
import type { BrowserTab } from "@/engine/browser/tabs";
import { nativeAnswerAuth, nativeAuthPending, nativeDialog, nativeDownload, nativeFocus, nativePicture, nativePlace, onNativeBrowser, type NativeAuth, type NativeDialog, type NativeDownload } from "@/ipc/nativeBrowser";
import { useMessages } from "@/i18n";
import { logError } from "@/lib/errorToast";
import { cn } from "@/lib/utils";
import { AccentButton, QuietButton } from "@/shell/buttons";
import { browserMessages } from "./messages";
import { Bar, PageDialog } from "./PageAsks";
import { siteOf } from "./sizes";

/** The canvas is still this long before a pan, a zoom or a drag counts as over. */
export const REST_MS = 150;
/** How often the view looks at what is over it and where it stands. */
const WATCH_MS = 120;

/** A downloaded file's name, from its address. */
export function downloadName(url: string): string {
  try {
    const last = new URL(url).pathname.split("/").filter(Boolean).pop();
    return last ? decodeURIComponent(last) : new URL(url).hostname;
  } catch {
    return url;
  }
}

interface Props {
  tab: BrowserTab;
  place: "pane" | "node";
  /** The pane or node is in sight and the window shown. */
  visible: boolean;
  /** Something the app cannot see lies over the view (the page's menus in the framed client): the picture shows. */
  covered?: boolean;
  /** The person points at something in the page (`./picking.ts`): it is live, as if they had clicked into it. */
  picking?: boolean;
  /** The page waits for an answer: a question of its own, or a sign-in. */
  onAsks?: (asks: boolean) => void;
  /** The chat's name and its project's, said with a page's sign-in request. */
  chat?: string;
  project?: string;
}

export function NativeView({ tab, place, visible, covered = false, picking = false, onAsks, chat = "", project = "" }: Props) {
  const t = useMessages(browserMessages);
  const n = t.native;
  const { tabId, threadId } = tab;
  const areaRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const zoom = useCanvas((s) => s.view.zoom);
  const [dialog, setDialog] = useState<NativeDialog | null>(null);
  const [download, setDownload] = useState<NativeDownload | null>(null);
  /** The page's sign-in requests waiting for the person, the first shown. */
  const [auths, setAuths] = useState<NativeAuth[]>([]);
  const auth = auths[0] ?? null;

  /** An agent drives the tab (it opened it) or it is loading: it keeps rendering while its picture shows. */
  const rest: "parked" | "hidden" = tab.automationOwner || tab.navStatus._tag === "Loading" ? "parked" : "hidden";
  const now = useRef({ visible, zoom, rest, picking, asks: false, url: tab.navStatus.url });
  now.current = { visible, zoom, rest, picking, asks: covered || dialog !== null || auth !== null || (download !== null && download.state !== "inProgress"), url: tab.navStatus.url };
  /** Looks again at once: set by the effect that owns the view. */
  const look = useRef<() => void>(() => {});
  const refresh = useRef<() => void>(() => {});

  useEffect(() => {
    const area = areaRef.current!;
    const canvas = canvasRef.current!;
    const context = canvas.getContext("2d");
    const swap: Swap = createSwap(
      tabId,
      nativeModeOf(tabId),
      {
        place: nativePlace,
        picture: nativePicture,
        focus: nativeFocus,
        draw: (image) => {
          canvas.width = image.width;
          canvas.height = image.height;
          context?.putImageData(image, 0, 0);
        },
        showPicture: (on) => {
          canvas.style.visibility = on ? "visible" : "hidden";
        },
        now: () => performance.now(),
        frame: () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
        onError: (what, error) => logError(what, error),
      },
    );
    /** Its node on the canvas: another one over it is drawn over the page, wherever the pointer is. */
    const nodeId = place === "node" ? area.closest(`[${NODE_ID_ATTRIBUTE}]`)?.getAttribute(NODE_ID_ATTRIBUTE) : null;
    let clicked = false;
    let pointed = false;
    let token = 0;
    let moving = false;
    let restTimer: ReturnType<typeof setTimeout> | undefined;
    let last: { x: number; y: number } | null = null;

    const evaluate = () => {
      const box = area.getBoundingClientRect();
      const ratio = window.devicePixelRatio || 1;
      const snapped = snapRect(box, ratio);
      const { visible: seen, zoom: scale, rest: waits, asks, picking: points } = now.current;
      // The keyboard goes to the page with it: its Escape ends it. The press on the button, outside of the page, does not.
      if (points && !pointed) token += 1;
      pointed = points;
      const exact = place === "pane" || Math.abs(scale - 1) < ZOOM_EPS;
      // The picture lies where the view will, on the same whole device pixels; scaled by the canvas, it fills its box.
      if (exact) {
        const at = pictureBox(box, snapped, ratio);
        Object.assign(canvas.style, { left: `${at.left}px`, top: `${at.top}px`, width: `${at.width}px`, height: `${at.height}px` });
      } else Object.assign(canvas.style, { left: "0px", top: "0px", width: "100%", height: "100%" });
      // A node dragged to another place moves under the view like a pan does: the picture shows until it is still.
      if (place === "node" && last && (last.x !== snapped.x || last.y !== snapped.y)) {
        moving = true;
        clearTimeout(restTimer);
        restTimer = setTimeout(settle, REST_MS);
      }
      last = { x: snapped.x, y: snapped.y };
      const covered = seen && (asks || (!!nodeId && hasNodeOver(nodeId, box)) || coveredBy(area));
      const live = wantsLive({ chatView: place === "pane", visible: seen, clicked: clicked || points, zoom: scale, covered, moving, inside: insideWindow(box) });
      swap.want({ live, rect: snapped, rest: waits, focus: token });
    };
    const settle = () => {
      moving = false;
      evaluate();
    };
    const move = () => {
      if (place !== "node") return;
      const starting = !moving;
      moving = true;
      clearTimeout(restTimer);
      restTimer = setTimeout(settle, REST_MS);
      // Only the start swaps: a pan changes the view on each frame, and each look would cost a frame.
      if (starting) evaluate();
    };
    look.current = evaluate;
    refresh.current = swap.refresh;

    // A press on the picture is a click into the page; a press anywhere else ends it.
    const pressed = (event: PointerEvent) => {
      // By where it fell: on the canvas, an inactive node lets the press through to Excalidraw's own canvas.
      const box = area.getBoundingClientRect();
      // Nor is a press on another node that lies over the page there: it, and the words that follow, are that node's.
      const over = !!nodeId && hasNodeOver(nodeId, { left: event.clientX, top: event.clientY, width: 0, height: 0 });
      const inside = !over && event.clientX >= box.left && event.clientX < box.right && event.clientY >= box.top && event.clientY < box.bottom && !(event.target instanceof Element && event.target.closest(OVERLAY_SELECTOR));
      if (inside === clicked) return;
      clicked = inside;
      if (inside) token += 1;
      evaluate();
    };
    document.addEventListener("pointerdown", pressed, true);
    const unsubscribe = canvasStore.subscribe((state, before) => {
      const a = state.view;
      const b = before.view;
      if (a.scrollX !== b.scrollX || a.scrollY !== b.scrollY || a.zoom !== b.zoom) move();
      // A node came over it, or left it.
      else if (state.over !== before.over || state.nodeRects !== before.nodeRects) evaluate();
    });
    const resizing = new ResizeObserver(evaluate);
    resizing.observe(area);
    // Pop-ups are portalled to the body: one coming or going is looked at at once.
    const popups = new MutationObserver((records) => {
      if (records.some((one) => [...one.addedNodes, ...one.removedNodes].some((node) => node instanceof Element && (node.matches(OVERLAY_SELECTOR) || node.querySelector(OVERLAY_SELECTOR))))) evaluate();
    });
    popups.observe(document.body, { childList: true, subtree: true });
    const timer = setInterval(evaluate, WATCH_MS);
    evaluate();

    return () => {
      document.removeEventListener("pointerdown", pressed, true);
      unsubscribe();
      resizing.disconnect();
      popups.disconnect();
      clearInterval(timer);
      clearTimeout(restTimer);
      look.current = () => {};
      refresh.current = () => {};
      // Not looked at: hidden, unless an agent works in it.
      swap.dispose(now.current.rest);
    };
  }, [tabId, place]);

  // What the pane knows changes what the view does: in sight or not, the zoom, an ask over it, where it waits.
  useEffect(() => look.current(), [visible, zoom, rest, dialog, download, covered, picking]);
  const asksNow = dialog !== null || auth !== null;
  useEffect(() => {
    onAsks?.(asksNow);
    return () => onAsks?.(false);
  }, [asksNow]);

  // A picture of a tab that loads, taken at a loading page's pace and once it has loaded; none for a page just shown.
  const loading = tab.navStatus._tag === "Loading";
  const wasLoading = useRef(false);
  useEffect(() => {
    const again = () => now.current.visible && refresh.current();
    if (!loading) {
      if (wasLoading.current) again();
      wasLoading.current = false;
      return;
    }
    wasLoading.current = true;
    const timer = setInterval(again, 1000);
    return () => clearInterval(timer);
  }, [loading]);

  // The page's own news: its questions, its downloads, the keyboard it took.
  useEffect(() => {
    let over = false;
    let unlisten: (() => void) | null = null;
    void onNativeBrowser((event) => {
      if (!("tabId" in event) || event.tabId !== tabId) return;
      if (event.kind === "dialog") setDialog(event.dialog);
      else if (event.kind === "auth") setAuths((was) => (was.some((a) => a.authId === event.auth.authId) ? was : [...was, event.auth]));
      else if (event.kind === "authClosed") setAuths((was) => was.filter((a) => a.authId !== event.authId));
      else if (event.kind === "dialogClosed") setDialog((was) => (was?.dialogId === event.dialogId ? null : was));
      else if (event.kind === "download") setDownload(event.download);
      // The page has the keyboard: a field of the app that still holds it would take it as well.
      else if (event.kind === "focus" && event.focused && document.activeElement instanceof HTMLElement && document.activeElement !== document.body) document.activeElement.blur();
    }).then(
      (un) => {
        if (over) un();
        else unlisten = un;
      },
      () => undefined,
    );
    return () => {
      over = true;
      unlisten?.();
      setDialog(null);
      setDownload(null);
      setAuths([]);
    };
  }, [tabId, threadId]);

  // A request asked while this view was not there waits under its deferral: read once the view is.
  useEffect(() => {
    let over = false;
    nativeAuthPending(tabId).then(
      (pending) => {
        if (!over && pending.length > 0) setAuths((was) => [...was, ...pending.filter((p) => !was.some((a) => a.authId === p.authId))]);
      },
      () => undefined,
    );
    return () => {
      over = true;
    };
  }, [tabId]);

  const answerAuth = (asked: NativeAuth, answer: { username: string; password: string } | null) => {
    setAuths((was) => was.filter((a) => a.authId !== asked.authId));
    nativeAnswerAuth(tabId, asked.authId, answer).catch((error: unknown) => logError("the sign-in was not answered", error));
  };

  const answer = (allow: boolean) => {
    const asked = download;
    setDownload(null);
    if (asked) nativeDownload(tabId, asked.downloadId, allow).catch((error: unknown) => logError("the download was not answered", error));
  };

  return (
    <div
      ref={areaRef}
      role="group"
      aria-label={n.page}
      data-page=""
      data-native-page={place}
      className={cn("relative min-h-0 flex-1 overflow-hidden bg-dp-field outline-none", place === "node" && "rounded-b-xl")}
    >
      <canvas ref={canvasRef} aria-hidden data-native-picture="" style={{ visibility: "hidden" }} className="absolute" />
      {dialog && (
        <div className="absolute inset-0 z-20 flex items-start justify-center p-3">
          <PageDialog
            key={`${dialog.dialogId}:${dialog.kind}:${dialog.message}`}
            dialog={{ dialogId: dialog.dialogId, type: dialog.kind, message: dialog.message, defaultValue: dialog.defaultText }}
            site={siteOf(now.current.url)}
            mine
            takesKeyboard={() => true}
            onAnswer={(input) => {
              if (input.type !== "dialog") return;
              nativeDialog(tabId, dialog.dialogId, input.accept, input.promptText).catch((error: unknown) => logError("the page's question was not answered", error));
            }}
          />
        </div>
      )}
      {auth && !dialog && (
        <div className="absolute inset-0 z-20 flex items-start justify-center p-3">
          <PageDialog
            key={auth.authId}
            dialog={{ dialogId: auth.authId, type: "confirm", message: "", defaultValue: "", authChallengeId: auth.authId }}
            site={auth.origin}
            mine
            takesKeyboard={() => true}
            details={
              <div data-sign-in-from="" className="flex flex-col gap-1 text-dp-text-2">
                <p>{t.signInFrom(project || n.thisProject, chat || n.thisChat)}</p>
                <p>{t.signInScheme(auth.scheme)}</p>
                {auth.pageOrigin && auth.pageOrigin !== auth.origin && <p className="text-dp-wait">{t.signInOtherSite(auth.pageOrigin)}</p>}
                {!auth.https && <p className="text-dp-wait">{t.signInNotSecure}</p>}
              </div>
            }
            onAnswer={(input) => {
              if (input.type !== "dialog") return;
              answerAuth(auth, input.accept ? { username: input.username ?? "", password: input.password ?? "" } : null);
            }}
          />
        </div>
      )}
      {download && download.state !== "inProgress" && (
        <div className="absolute inset-x-2 bottom-2 z-10 flex flex-col gap-2">
          <Bar data-page-download={download.state} asked={download.state === "asked" ? download.downloadId : null}>
            <p className="min-w-0 flex-1 truncate" title={download.path ?? download.url}>
              {download.state === "asked" ? n.offers(downloadName(download.url)) : download.state === "completed" ? n.saved(download.path ?? downloadName(download.url)) : download.state === "interrupted" ? n.interrupted : n.refused}
            </p>
            <QuietButton onClick={() => (download.state === "asked" ? answer(false) : setDownload(null))}>{download.state === "asked" ? t.discard : n.dismiss}</QuietButton>
            {download.state === "asked" && <AccentButton onClick={() => answer(true)}>{n.allow}</AccentButton>}
          </Bar>
        </div>
      )}
    </div>
  );
}
