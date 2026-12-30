import { useCallback, useEffect, useRef, type CSSProperties } from "react";
import { toast, useSonner, type ToastT } from "sonner";
import { useTheme } from "@/app/theme";
import { useChatOnScreen } from "@/chat/chatViewStore";
import { TOAST_ASKS, Toaster } from "@/components/ui/sonner";
import { useMessages } from "@/i18n";
import { DOCK_TOP, LANE_BOTTOM, LANE_RIGHT } from "./layout";
import { shellMessages } from "./messages";
import { OVERLAY_TOP } from "./overlayBounds";
import { TOAST_GAP, TOAST_WIDTH, useToastOffset } from "./toastLift";

/** Toasts stand at the lane's foot (shell/layout.ts): one gap above the command band, clear of the zoom control. */
export const TOAST_BOTTOM = LANE_BOTTOM;

/** And on the lane's edge: clear of the activity rail, the right edge the lane's surfaces share. */
export const TOAST_RIGHT = LANE_RIGHT;

/**
 * In the Chat view the message field and its Send are at the foot, in a page the app cannot read, at a width that moves
 * with the window and the side panel: the toasts stand at the top instead, under the page's header (52 px).
 */
export const TOAST_TOP = DOCK_TOP + 52 + TOAST_GAP;

/** What the toasts at the top leave of the window's foot to the message field at rest. */
const FIELD_ROOM = 160;

/** How many toasts stand at once, the newest. One that waits for the person is never counted out (`visibleToasts`). */
export const MAX_TOASTS = 4;

/**
 * The toasts that show, of those standing (`durations`, the newest first): the newest MAX_TOASTS, and as many more as it
 * takes to reach the oldest that stays until it is answered or closed. News never hides a question: a Land question used to
 * lie unseen behind three newer toasts.
 */
export function visibleToasts(durations: readonly (number | undefined)[]): number {
  return Math.max(MAX_TOASTS, durations.lastIndexOf(Infinity) + 1);
}

/** The room one toast takes of the window's height: a title, two lines of a sentence, and the gap. */
const TOAST_STEP = 90;

/**
 * What to let go when more toasts stay (`standing`, the newest first) than `room` holds: the oldest that asks nothing, an
 * error or an agent's end, which the log and the bell keep. A question never goes: at the far end of a stack taller than
 * the window it would stand out of sight.
 */
export function beyondRoom(standing: readonly Pick<ToastT, "id" | "duration" | "jsx" | "classNames">[], room: number): (string | number)[] {
  const staying = standing.filter((toast) => toast.duration === Infinity);
  const asksNothing = staying.filter((toast) => !toast.jsx && !toast.classNames?.toast?.includes(TOAST_ASKS));
  const over = Math.min(staying.length - Math.max(room, 1), asksNothing.length);
  return over > 0 ? asksNothing.slice(-over).map((toast) => toast.id) : [];
}

const listOf = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>("[data-sonner-toaster]") : null);

/**
 * The toasts wait while the keyboard is on one, as they do under the pointer: sonner pauses its timers for the pointer
 * alone, and Undo left from under the keyboard. It knows the pointer by its events on the list, so the focus gives it
 * those. A toast that leaves with the focus on it tells nobody: what is held is let go as the toasts change.
 */
function useHeldByKeyboard(toasts: unknown) {
  const held = useRef<HTMLElement | null>(null);
  const letGo = useCallback(() => {
    const list = held.current;
    held.current = null;
    if (list && !list.matches(":hover")) list.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body }));
  }, []);
  useEffect(() => {
    const focused = (event: FocusEvent) => {
      const list = listOf(event.target);
      if (!list) return;
      held.current = list;
      list.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    };
    const blurred = (event: FocusEvent) => {
      if (held.current && listOf(event.relatedTarget) !== held.current) letGo();
    };
    document.addEventListener("focusin", focused);
    document.addEventListener("focusout", blurred);
    return () => {
      document.removeEventListener("focusin", focused);
      document.removeEventListener("focusout", blurred);
    };
  }, [letGo]);
  useEffect(() => {
    if (held.current && !held.current.contains(document.activeElement)) letGo();
  }, [toasts, letGo]);
}

/**
 * The app's toasts, in the app's theme, all in the bottom-right corner, at the right lane's foot and its width (at the
 * top right in the Chat view): kept off
 * an open work window (left of it, or down in the bottom band) and clear of a rail popover while one is open. They stand
 * open, one above another, each read whole: a pile showed one and hid what it was on. Lifted over a popover or a Fleet's
 * panel, they pile up once they no longer fit above it, and open under the pointer.
 */
export function AppToaster() {
  const theme = useTheme();
  const t = useMessages(shellMessages).toasts;
  const chat = useChatOnScreen().open;
  const offset = useToastOffset({ bottom: TOAST_BOTTOM, right: TOAST_RIGHT }, chat ? { top: TOAST_TOP, right: TOAST_RIGHT } : null);
  const { toasts } = useSonner();
  useHeldByKeyboard(toasts);
  const taken = "top" in offset ? offset.top + FIELD_ROOM : offset.bottom + OVERLAY_TOP;
  const room = Math.floor((window.innerHeight - taken) / TOAST_STEP);
  useEffect(() => {
    for (const id of beyondRoom(toasts as ToastT[], room)) toast.dismiss(id);
  }, [toasts, room]);
  return (
    <Toaster
      theme={theme}
      position={"top" in offset ? "top-right" : "bottom-right"}
      offset={offset}
      expand={("bottom" in offset && offset.bottom <= TOAST_BOTTOM) || toasts.length <= room}
      visibleToasts={visibleToasts(toasts.map((toast) => toast.duration))}
      dismissLabel={t.dismiss}
      style={{ "--width": `${TOAST_WIDTH}px` } as CSSProperties}
    />
  );
}
