import { useEffect } from "react";
import { useSonner } from "sonner";
import { tellClient } from "./bridge";

/*
 * Over the Chat view the app's toasts hang from the top right (shell/AppToaster.tsx), and the page's own notices stand at
 * its bottom right: with several of the app's and a long message in the field, the two would meet. The page, a frame, does
 * not see the app's: it is told how far down they reach (t3/noticePlace.ts).
 */

/** Sonner's gap between two toasts. */
const BETWEEN = 14;

/** How far down the app's toasts reach from `top` (the frame's), 0 with none at the top. The ones on their way out count no more. */
export function toastsReach(top: number): number {
  const list = document.querySelector<HTMLElement>('[data-sonner-toaster][data-y-position="top"]');
  const heights = Array.from(list?.querySelectorAll<HTMLElement>('[data-sonner-toast]:not([data-removed="true"])') ?? [], (toast) => toast.offsetHeight);
  if (!list || heights.length === 0) return 0;
  const start = parseFloat(getComputedStyle(list).top) || 0;
  return Math.max(0, Math.round(start + heights.reduce((sum, height) => sum + height, 0) + BETWEEN * (heights.length - 1) - top));
}

/** Tells the page in `frame` as the app's toasts come, change and go. */
export function useToastsTold(frame: () => HTMLElement | null) {
  const { toasts } = useSonner();
  useEffect(() => {
    // Measured once sonner has laid them out.
    const asked = requestAnimationFrame(() => tellClient({ dp: "toasts", reach: toastsReach(frame()?.getBoundingClientRect().top ?? 0) }));
    return () => cancelAnimationFrame(asked);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `frame` reads a ref
  }, [toasts]);
}
