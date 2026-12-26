import { useEffect, useRef } from "react";

/**
 * Ctrl+B puts the Chat view's list away and back, as the chat page has it for its sidebar: heard wherever the keyboard is
 * in the view (the chat page hears its own), never in a terminal or an editor, whose key it is.
 */
export function useListKey(toggle: () => void) {
  const now = useRef(toggle);
  now.current = toggle;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "b" || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.defaultPrevented || event.repeat) return;
      const { target } = event;
      if (target instanceof Element && target !== document.body && (!target.closest("[data-chat-view], [data-chat-list], [data-chat-side]") || target.closest(".xterm, .cm-editor"))) return;
      event.preventDefault();
      now.current();
    };
    // On the way down: the message field keeps its own keys from what is under the view.
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, []);
}
