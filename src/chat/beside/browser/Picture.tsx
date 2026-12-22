/*
 * The picture of one tab and the person's hand on it: the engine's frames painted on a canvas, mouse, wheel and keys
 * sent back. One per tab, keyed by its chat and tab, so no frame of one is ever painted for another.
 */
import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
} from "react";
import { InlineProblem } from "@/components/InlineProblem";
import { releaseToCanvas } from "@/canvas/canvasFocus";
import type { Size, ViewportSetting } from "@/engine/browser/devices";
import { keyInput, mouseInput, wheelInput } from "@/engine/browser/input";
import { openPicture } from "@/engine/browser/live";
import { tabSleep, type Watch } from "@/engine/browser/sleep";
import {
  createPreviewFramePainter,
  type PreviewStreamClient,
  type PreviewStreamControl,
  type PreviewStreamDownload,
  type PreviewStreamFileChooser,
  type PreviewStreamInput,
  type PreviewStreamSelectMenu,
} from "@/engine/browser/stream";
import { useMessages } from "@/i18n";
import { logError } from "@/lib/errorToast";
import { cn } from "@/lib/utils";
import { QuietButton } from "@/shell/buttons";
import { browserMessages } from "./messages";
import { DownloadOffer, FileAsk, OVER, PageDialog, PageSelect } from "./PageAsks";
import { capFor, fitPage, siteOf } from "./sizes";

/** What the toolbar may do with the tab on screen. */
export interface Hand {
  send: (input: PreviewStreamInput) => boolean;
  controller: PreviewStreamControl["controller"] | null;
  canOperate: boolean;
}

/** Why nothing more comes of this picture. */
type End = { kind: "setup"; need: "sandbox" | "libraries" } | { kind: "unavailable"; reason: string } | { kind: "gone" } | { kind: "lost"; error: unknown };

/** A wait before "the first time" is said: a browser already there shows its page well before. */
const SLOW_MS = 4000;

interface Props {
  threadId: string;
  tabId: string;
  /** The tab's address, for the name a page's box is signed with. */
  url?: string;
  /** The page's title, kept with a tab put to sleep. */
  title?: string;
  /** The person's own tab: left unseen on a moving page, it sleeps (`tabSleep`). */
  sleepable?: boolean;
  /** The browser profile the tab was opened with, kept with a tab put to sleep. */
  profileId?: string;
  /** Why the page did not load, when it did not. */
  failedToLoad?: string;
  blank: boolean;
  viewport?: ViewportSetting;
  /** Whether the picture is in sight: out of it the engine sends none, and the tab is let go. */
  visible: boolean;
  /** How large the place is drawn on the screen: the canvas's zoom, 1 beside a chat. */
  zoom: number;
  agent: string;
  place: "pane" | "node";
  onHand: (hand: Hand | null) => void;
  onPageSize: (size: Size) => void;
  /** A page the person was using opened another tab. */
  onPopup: (tabId: string) => void;
  onRetry: () => void;
}

/** The size of an element as it is laid out, unchanged by the canvas's zoom. */
function useArea(ref: RefObject<HTMLElement | null>): Size {
  const [area, setArea] = useState<Size>({ width: 0, height: 0 });
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const read = () => setArea((was) => (was.width === element.clientWidth && was.height === element.clientHeight ? was : { width: element.clientWidth, height: element.clientHeight }));
    read();
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return area;
}

/** The screen's pixels per CSS pixel, which change as the window goes to another screen. */
function usePixelRatio(): number {
  const [ratio, setRatio] = useState(() => window.devicePixelRatio || 1);
  useEffect(() => {
    const read = () => setRatio(window.devicePixelRatio || 1);
    const media = window.matchMedia(`(resolution: ${ratio}dppx)`);
    media.addEventListener("change", read);
    return () => media.removeEventListener("change", read);
  }, [ratio]);
  return ratio;
}

export function Picture(props: Props) {
  const { threadId, tabId, visible, zoom, place, agent } = props;
  const t = useMessages(browserMessages);
  const areaRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sinkRef = useRef<HTMLTextAreaElement>(null);
  const client = useRef<PreviewStreamClient | null>(null);
  const area = useArea(areaRef);
  const ratio = usePixelRatio();

  const [page, setPage] = useState<Size | null>(null);
  const [control, setControl] = useState<PreviewStreamControl | null>(null);
  const [painted, setPainted] = useState(false);
  const [connected, setConnected] = useState(false);
  const [end, setEnd] = useState<End | null>(null);
  const [menu, setMenu] = useState<PreviewStreamSelectMenu | null>(null);
  const [chooser, setChooser] = useState<PreviewStreamFileChooser | null>(null);
  const [download, setDownload] = useState<PreviewStreamDownload | null>(null);
  const [typing, setTyping] = useState(false);
  const slow = useSlow(!painted && !end);

  /** What the listeners read, as it stands now. */
  const now = useRef({ visible, control, page, zoom, onPopup: props.onPopup });
  now.current = { ...now.current, visible, page, zoom, onPopup: props.onPopup };
  /** What a tab put to sleep is woken with, as it stands when the person looks away. */
  const bed = useRef({ url: props.url, title: props.title, viewport: props.viewport, profileId: props.profileId, sleepable: props.sleepable === true });
  bed.current = { url: props.url, title: props.title, viewport: props.viewport, profileId: props.profileId, sleepable: props.sleepable === true };
  /** The person typed into the page: what they typed would be lost to a sleep. */
  const wrote = useRef(false);
  const watch = useRef<Watch | null>(null);
  const mine = () => now.current.control?.controller === "you";
  const send = (input: PreviewStreamInput | null) => {
    const sent = input ? (client.current?.send(input) ?? false) : false;
    if (sent && (input?.type === "key" || input?.type === "text")) wrote.current = true;
    return sent;
  };

  /** Keys and the button the page was told are down, so that none is left held in it. */
  const keys = useRef(new Map<string, { key: string; code: string; keyCode: number }>());
  const press = useRef<{ release: () => void } | null>(null);
  const letGo = () => {
    for (const { key, code, keyCode } of keys.current.values()) send({ type: "key", action: "up", key, code, keyCode, modifiers: 0 });
    keys.current.clear();
    press.current?.release();
  };

  /** Takes the tab when nobody holds it: never from an agent or another view. */
  const take = () => {
    const held = now.current.control;
    if (now.current.visible && held?.canOperate && held.controller === "unclaimed") client.current?.send({ type: "takeControl" });
  };

  useEffect(() => {
    const painter = createPreviewFramePainter(canvasRef.current!, () => {
      setPainted(true);
      watch.current?.frame();
    });
    const box = areaRef.current!;
    const cap = capFor({ width: box.clientWidth, height: box.clientHeight }, null, now.current.zoom, window.devicePixelRatio || 1);
    asked.current = cap;
    client.current = openPicture(
      { threadId, tabId, maxWidth: cap.width, maxHeight: cap.height, paused: !now.current.visible },
      {
        onFrame: painter.paint,
        onViewport: setPage,
        onControl: (next) => {
          now.current.control = next;
          setControl(next);
          if (next.controller !== "you") {
            keys.current.clear();
            setMenu(null);
          }
          take();
        },
        onConnectedChange: (on) => {
          setConnected(on);
          if (on) return;
          now.current.control = null;
          setControl(null);
        },
        onClipboard: (text) => {
          // Only what the person themselves copied in the page reaches their clipboard.
          if (document.activeElement === sinkRef.current && mine()) void navigator.clipboard?.writeText(text).catch((error: unknown) => logError("the page's copy was not kept", error));
        },
        onDownload: setDownload,
        onFileChooser: setChooser,
        onSelectMenu: setMenu,
        onPopup: (id) => mine() && now.current.onPopup(id),
        onHostSetup: (setup) => setEnd({ kind: "setup", need: setup.need }),
        onUnavailable: (reason) => setEnd({ kind: "unavailable", reason }),
        onGone: () => setEnd({ kind: "gone" }),
        onFailed: (error) => {
          logError("the browser's picture was lost", error);
          setEnd({ kind: "lost", error });
        },
      },
    );
    return () => {
      letGo();
      painter.stop();
      client.current?.stop();
      client.current = null;
    };
  }, [threadId, tabId]);

  // In sight, the tab is seen: once no view sees it, a moving page of the person's sleeps a while later.
  useEffect(() => {
    if (!visible) return;
    const seen = tabSleep.watch(threadId, tabId);
    watch.current = seen;
    return () => {
      watch.current = null;
      const { url, title, viewport, profileId, sleepable } = bed.current;
      // Never a tab an agent drives, nor a page the person typed into.
      const may = sleepable && !wrote.current && now.current.control?.controller !== "agent" && url && url !== "about:blank";
      seen.leave(may ? { url, title, viewport, profileId } : null);
    };
  }, [visible, threadId, tabId]);

  // Out of sight: no frames, and the tab is let go so that another view, or the agent, holds it freely.
  useEffect(() => {
    if (visible) {
      client.current?.setPaused(false);
      take();
      return;
    }
    letGo();
    if (mine()) client.current?.send({ type: "releaseControl" });
    client.current?.setPaused(true);
  }, [visible]);

  const holds = control?.controller === "you";
  // "Fit": the page takes the size of its place, as its holder says it.
  const fills = !props.viewport || props.viewport._tag === "fill";
  useEffect(() => {
    if (!fills || !holds || !visible || area.width < 1 || area.height < 1) return;
    const timer = setTimeout(() => send({ type: "resize", width: area.width, height: area.height }), 150);
    return () => clearTimeout(timer);
  }, [fills, holds, visible, area.width, area.height]);

  const asked = useRef<Size>({ width: 0, height: 0 });
  useEffect(() => {
    if (!page) return;
    props.onPageSize(page);
    const timer = setTimeout(() => {
      const cap = capFor(area, page, zoom, ratio);
      if (!visible || (cap.width === asked.current.width && cap.height === asked.current.height)) return;
      asked.current = cap;
      client.current?.setFrameCap(cap.width, cap.height);
    }, 300);
    return () => clearTimeout(timer);
  }, [area.width, area.height, page?.width, page?.height, zoom, ratio, visible]);

  useEffect(() => {
    props.onHand({ send: (input) => client.current?.send(input) ?? false, controller: control?.controller ?? null, canOperate: control?.canOperate === true });
    return () => props.onHand(null);
  }, [control]);

  // The wheel over a page the person holds is the page's; else it stays the canvas's or the pane's.
  useEffect(() => {
    const canvas = canvasRef.current!;
    let pending: Extract<PreviewStreamInput, { type: "wheel" }> | null = null;
    let frame = 0;
    const wheel = (event: WheelEvent) => {
      const size = now.current.page;
      if (!mine() || !size || event.ctrlKey) return;
      event.preventDefault();
      event.stopPropagation();
      const input = wheelInput(event, canvas.getBoundingClientRect(), size);
      if (input?.type !== "wheel") return;
      pending = pending ? { ...input, deltaX: input.deltaX + pending.deltaX, deltaY: input.deltaY + pending.deltaY } : input;
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        send(pending);
        pending = null;
      });
    };
    canvas.addEventListener("wheel", wheel, { passive: false });
    return () => {
      cancelAnimationFrame(frame);
      canvas.removeEventListener("wheel", wheel);
    };
  }, []);

  const mouse = (action: "move" | "down" | "up", event: MouseEvent) => {
    const size = now.current.page;
    return size && canvasRef.current ? mouseInput(action, event, canvasRef.current.getBoundingClientRect(), size) : null;
  };

  const onMouseDown = (event: ReactMouseEvent) => {
    if (!mine() || !now.current.page) return;
    event.preventDefault();
    event.stopPropagation();
    sinkRef.current?.focus({ preventScroll: true });
    // The mouse's own back and forward buttons.
    if (event.button === 3 || event.button === 4) return void send({ type: "history", delta: event.button === 3 ? -1 : 1 });
    press.current?.release();
    send(mouse("down", event.nativeEvent));
    let last: MouseEvent = event.nativeEvent;
    const drag = (moved: MouseEvent) => {
      last = moved;
      send(mouse("move", moved));
    };
    const up = (released: MouseEvent) => {
      window.removeEventListener("mousemove", drag);
      window.removeEventListener("mouseup", up);
      press.current = null;
      send(mouse("up", released));
    };
    window.addEventListener("mousemove", drag);
    window.addEventListener("mouseup", up);
    press.current = { release: () => up(last) };
  };

  // A pointer passing over: one move a frame is enough.
  const hover = useRef<{ frame: number; input: PreviewStreamInput | null }>({ frame: 0, input: null });
  useEffect(() => () => cancelAnimationFrame(hover.current.frame), []);
  const onMouseMove = (event: ReactMouseEvent) => {
    if (!mine() || press.current) return;
    hover.current.input = mouse("move", event.nativeEvent);
    hover.current.frame ||= requestAnimationFrame(() => {
      hover.current.frame = 0;
      send(hover.current.input);
    });
  };

  /** The way out, which no page can take: it is never sent. */
  const leave = () => {
    letGo();
    sinkRef.current?.blur();
    if (place === "node") releaseToCanvas();
    else areaRef.current?.focus();
  };

  const onKeyDown = (event: ReactKeyboardEvent) => {
    // Nothing typed to a page goes further than the page.
    event.stopPropagation();
    if (event.key === "Escape" && event.shiftKey) {
      event.preventDefault();
      return leave();
    }
    const key = event.nativeEvent;
    // Composed text comes whole, at the composition's end.
    if (key.isComposing || key.keyCode === 229 || key.key === "Process" || key.key === "Unidentified" || key.key === "Dead") return;
    // Pasting is the field's: its paste event carries the text.
    if ((((key.ctrlKey || key.metaKey) && !key.altKey && key.key.toLowerCase() === "v") || (key.shiftKey && key.key === "Insert"))) return;
    event.preventDefault();
    const input = keyInput("down", key);
    if (input?.type !== "key") return;
    keys.current.set(key.code || key.key, { key: key.key, code: key.code, keyCode: key.keyCode });
    // Enter types a line break: without it a form is not sent.
    send(key.key === "Enter" && !key.ctrlKey && !key.metaKey ? { ...input, text: "\r" } : input);
  };
  const onKeyUp = (event: ReactKeyboardEvent) => {
    event.stopPropagation();
    if (keys.current.delete(event.nativeEvent.code || event.nativeEvent.key)) send(keyInput("up", event.nativeEvent));
  };
  const typed = (text: string) => text && send({ type: "text", text });
  const onPaste = (event: ClipboardEvent) => {
    event.preventDefault();
    typed(event.clipboardData.getData("text/plain"));
  };
  const onInput = (event: FormEvent<HTMLTextAreaElement>) => {
    if ((event.nativeEvent as InputEvent).isComposing) return;
    typed(event.currentTarget.value);
    event.currentTarget.value = "";
  };

  const takeOver = () => {
    client.current?.send({ type: "takeControl" });
    sinkRef.current?.focus({ preventScroll: true });
  };
  const back = () => sinkRef.current?.focus({ preventScroll: true });

  const shown = page ? fitPage(area, page) : null;
  const scale = shown && page ? shown.width / page.width : 0;
  const other = control && control.controller !== "you" && control.controller !== "unclaimed" ? control.controller : null;
  const dialog = control?.dialog ?? null;
  const covered = end !== null || !painted || props.blank || props.failedToLoad !== undefined;
  // A blank or failed page may send no frame: the engine there is enough to say so.
  const bare = props.blank || props.failedToLoad !== undefined;
  const there = !end && (painted || (connected && bare));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {control && (other || !control.canOperate) && (
        <div role="status" data-page-control={other ?? "watch"} className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-dp-line bg-dp-accent-soft px-3 py-1">
          <p className="min-w-0 flex-1 text-xs text-dp-text">{!control.canOperate ? t.watchOnly : other === "agent" ? t.agentHas(agent) : t.otherHas}</p>
          {other === "agent" && control.canOperate && <QuietButton onClick={takeOver}>{t.takeOver}</QuietButton>}
        </div>
      )}
      <div
        ref={areaRef}
        tabIndex={0}
        role="group"
        aria-label={t.page}
        data-page=""
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.target !== event.currentTarget) return;
          event.preventDefault();
          back();
        }}
        className={cn(
          "relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-dp-field outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:ring-inset",
          typing && "ring-2 ring-dp-accent/70 ring-inset",
        )}
      >
        <canvas
          ref={canvasRef}
          aria-hidden
          onMouseDown={onMouseDown}
          onMouseMove={onMouseMove}
          onContextMenu={(event) => event.preventDefault()}
          style={shown ? { width: shown.width, height: shown.height } : { display: "none" }}
          className={cn("block shrink-0", covered && "invisible")}
        />
        <textarea
          ref={sinkRef}
          data-page-keys=""
          tabIndex={-1}
          aria-label={t.pageKeys}
          aria-description={t.leave}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          onFocus={() => setTyping(true)}
          onBlur={() => {
            setTyping(false);
            letGo();
          }}
          onKeyDown={onKeyDown}
          onKeyUp={onKeyUp}
          onPaste={onPaste}
          onInput={onInput}
          onCompositionEnd={(event) => {
            typed(event.data);
            event.currentTarget.value = "";
          }}
          className="pointer-events-none absolute top-0 left-0 size-px resize-none opacity-0"
        />

        {end?.kind === "setup" && <InlineProblem tone="warning" title={t.setup[end.need]} action={{ label: t.retry, onClick: props.onRetry }} />}
        {end?.kind === "unavailable" && <InlineProblem title={t.unavailable} error={end.reason} action={{ label: t.retry, onClick: props.onRetry }} />}
        {end?.kind === "lost" && <InlineProblem title={t.lost} error={end.error} action={{ label: t.retry, onClick: props.onRetry }} />}
        {end?.kind === "gone" && <p className="p-4 text-xs text-dp-text-2">{t.gone}</p>}
        {!end && !there && (
          <div role="status" data-page-starting="" className="p-4 text-center">
            <p className="text-(length:--text-ui) text-dp-text">{t.starting}</p>
            {slow && <p className="mt-1 text-xs text-dp-text-2">{t.firstTime}</p>}
          </div>
        )}
        {there && props.failedToLoad !== undefined && <InlineProblem title={t.cannotLoad} error={props.failedToLoad || undefined} />}
        {there && props.failedToLoad === undefined && props.blank && <p className="p-4 text-center text-xs text-dp-text-2">{t.blank}</p>}

        {!end && painted && !connected && (
          <p role="status" className={cn(OVER, "absolute top-2 left-1/2 -translate-x-1/2 py-1 text-xs text-dp-text")}>
            {t.reconnecting}
          </p>
        )}
        {menu && page && canvasRef.current && (
          <PageSelect
            menu={menu}
            left={Math.max(0, Math.min(area.width - 160, canvasRef.current.offsetLeft + menu.x * scale))}
            top={Math.max(0, Math.min(area.height - 232, canvasRef.current.offsetTop + (menu.y + menu.height) * scale))}
            onPick={(index) => {
              setMenu(null);
              send({ type: "selectMenu", id: menu.id, index });
              back();
            }}
            onClose={() => {
              setMenu(null);
              back();
            }}
          />
        )}
        {dialog && (
          <div className="absolute inset-0 z-20 flex items-start justify-center p-3">
            <PageDialog
              key={`${dialog.dialogId ?? dialog.authChallengeId ?? ""}:${dialog.type}:${dialog.message}`}
              dialog={dialog}
              site={siteOf(props.url)}
              mine={control!.controller === "you"}
              takesKeyboard={() => document.activeElement === sinkRef.current}
              onAnswer={(input) => {
                send(input);
                back();
              }}
              onTakeOver={control!.canOperate ? takeOver : undefined}
            />
          </div>
        )}
        {(chooser || download) && (
          <div className="absolute inset-x-2 bottom-2 z-10 flex flex-col gap-2">
            {chooser && <FileAsk key={chooser.uploadUrl} chooser={chooser} onDone={() => setChooser(null)} />}
            {download && <DownloadOffer key={download.url} download={download} onDone={() => setDownload(null)} />}
          </div>
        )}
        {typing && !chooser && !download && (
          <p aria-hidden data-page-hint="" className={cn(OVER, "pointer-events-none absolute right-2 bottom-2 z-10 px-2 py-1 text-xs text-dp-text-2")}>
            {t.leave}
          </p>
        )}
      </div>
    </div>
  );
}

/** True once a wait has lasted long enough to be explained. */
function useSlow(waiting: boolean): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!waiting) return setSlow(false);
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, [waiting]);
  return slow;
}
