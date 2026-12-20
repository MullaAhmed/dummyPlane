import { useEffect, useState, type RefObject } from "react";
import { watchChat } from "@/engine/manage/live";

/**
 * Tells the engine that the chat is being seen, for as long as `looking` and the window is in sight: its news is then no
 * news in the list. A chat is looked at in the chat view, or on a card that has the keyboard; a card merely in sight on
 * the canvas is one of many, and stays unread.
 */
export function useSeen(threadId: string | undefined, looking: boolean) {
  useEffect(() => {
    if (!threadId || !looking) return;
    let stop: (() => void) | null = null;
    const follow = () => {
      const visible = document.visibilityState === "visible";
      if (visible) stop ??= watchChat(threadId);
      else {
        stop?.();
        stop = null;
      }
    };
    follow();
    document.addEventListener("visibilitychange", follow);
    return () => {
      document.removeEventListener("visibilitychange", follow);
      stop?.();
    };
  }, [threadId, looking]);
}

/** Whether the keyboard is in `root`. Native events: the canvas's cards are drawn below React's root listener. */
export function useHasKeyboard(root: RefObject<HTMLElement | null>): boolean {
  const [has, setHas] = useState(false);
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const enter = () => setHas(true);
    const leave = (event: FocusEvent) => setHas(event.relatedTarget instanceof Node && element.contains(event.relatedTarget));
    element.addEventListener("focusin", enter);
    element.addEventListener("focusout", leave);
    return () => {
      element.removeEventListener("focusin", enter);
      element.removeEventListener("focusout", leave);
    };
  }, [root]);
  return has;
}
