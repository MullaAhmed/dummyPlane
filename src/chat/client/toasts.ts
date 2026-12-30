import { useEffect } from "react";
import { useSonner } from "sonner";
import { createStore } from "zustand";
import { LANE_BOTTOM } from "@/shell/layout";
import { TOAST_GAP, TOAST_WIDTH } from "@/shell/toastLift";

/*
 * Where the app's toasts stand in the corner of the Chat view's page's notices, the page, a frame, does not see them: it
 * is told how high they reach, and lifts its own over them (t3/toasts.ts). Over the Chat view the app's stand at the top
 * right (shell/AppToaster.tsx), so the corner is the page's and it is told of none.
 */

/** The app's toasts as they stand in its window: the height of their stack, and what it keeps from the window's foot and right edge. Null with none. */
export interface ToastStack {
  height: number;
  bottom: number;
  right: number;
}
export const toastStackStore = createStore<{ stack: ToastStack | null }>()(() => ({ stack: null }));

/** Sonner's gap between two toasts. */
const BETWEEN = 14;

/** The app's toasts, read off the window. The ones on their way out count no more. */
export function readToasts(): ToastStack | null {
  const list = document.querySelector<HTMLElement>("[data-sonner-toaster]");
  const toasts = Array.from(list?.querySelectorAll<HTMLElement>('[data-sonner-toast]:not([data-removed="true"])') ?? []);
  // At the top they are not in the corner.
  if (!list || list.dataset.yPosition === "top" || toasts.length === 0) return null;
  const { bottom, right } = getComputedStyle(list);
  return { height: toasts.reduce((sum, toast) => sum + toast.offsetHeight, 0) + BETWEEN * (toasts.length - 1), bottom: parseFloat(bottom) || 0, right: parseFloat(right) || 0 };
}

/** What the page's notices keep from the right edge of its frame, and from its foot: they stand on the app's own line (t3/framed.css). */
const NOTICE_RIGHT = 24;

/** How much higher than their own place the page's notices stand, clear of the app's toasts; 0 where the two do not meet. */
export function roomFor(stack: ToastStack | null, frame: { right: number; bottom: number }, window: { width: number; height: number }): number {
  if (!stack) return 0;
  const right = window.width - stack.right;
  const noticeRight = frame.right - NOTICE_RIGHT;
  if (right - TOAST_WIDTH >= noticeRight || noticeRight - TOAST_WIDTH >= right) return 0;
  const top = window.height - stack.bottom - stack.height;
  return Math.max(0, frame.bottom - LANE_BOTTOM - top + TOAST_GAP);
}

/** Keeps the page in `iframe` told of that height. `ready`: the page is there. */
export function tellToasts(iframe: HTMLIFrameElement, tell: (message: object) => void) {
  let there = false;
  let told = 0;
  const say = () => {
    if (!there) return;
    const { stack } = toastStackStore.getState();
    const room = stack ? roomFor(stack, iframe.getBoundingClientRect(), { width: window.innerWidth, height: window.innerHeight }) : 0;
    if (room !== told) tell({ dp: "toasts", room: (told = room) });
  };
  return {
    ready() {
      there = true;
      told = 0;
      say();
    },
    stop: toastStackStore.subscribe(say),
  };
}

/** Reads the app's toasts as they come, change and go, while the Chat view's page is there. */
export function useToastStack() {
  const { toasts } = useSonner();
  useEffect(() => {
    // Measured once sonner has laid them out.
    const frame = requestAnimationFrame(() => toastStackStore.setState({ stack: readToasts() }));
    return () => cancelAnimationFrame(frame);
  }, [toasts]);
}
