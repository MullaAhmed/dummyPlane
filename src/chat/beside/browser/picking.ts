/*
 * The person points at something in the page of a tab and it goes to the chat's message field, as a picture with a name
 * (engine/picked.ts). The button in the browser's bar starts it, and nothing else does; the browser draws the outline and
 * takes the click, away from the page (src-tauri/src/browser/pick.rs). Escape, the button again, another tab, or a page
 * that goes or is out of sight ends it.
 */
import { useEffect, useRef, useState } from "react";
import { NODE_ID_ATTRIBUTE } from "@/canvas/liveControls";
import { attachPicked } from "@/engine/chatFiles";
import { pickedOf, pictureOf } from "@/engine/picked";
import { nativePick, nativePickCancel } from "@/ipc/nativeBrowser";

/** Why nothing can be picked now, by the word `browserMessages.pick.why` has a sentence for. The first three are the host's too (`picked::refusal`). */
export const NOT_NOW = ["agent", "reload", "asks", "noPage", "zoom", "guard"] as const;
export type NotNow = (typeof NOT_NOW)[number];

/** The host's own word for why it refused, or null for any other failure. */
export function notNowOf(error: unknown): NotNow | null {
  const said = error instanceof Error ? error.message : String(error);
  return NOT_NOW.find((word) => said === word || said.endsWith(`: ${word}`)) ?? null;
}

/** The keyboard goes to the card's field, at the end of what is written there: the words come next. */
function focusCard(nodeId: string) {
  requestAnimationFrame(() => {
    const field = document.querySelector<HTMLTextAreaElement>(`[${NODE_ID_ATTRIBUTE}="${CSS.escape(nodeId)}"] [data-chat-field]`) ?? document.querySelector<HTMLTextAreaElement>("[data-chat-field]");
    field?.focus({ preventScroll: true });
    field?.setSelectionRange(field.value.length, field.value.length);
  });
}

export interface Picking {
  /** The tab in which the person points now. */
  tabId: string | null;
  /** Starts it in the tab shown, or ends it. */
  toggle: () => void;
}

/**
 * `tabId`: the tab shown, null while there is none in sight. `onPicked`: where the keyboard goes then, the card's field when
 * not said. `onFailed`: it did not come to a pick, and the person did not end it.
 */
export function usePicking({ nodeId, tabId, onPicked = focusCard, onFailed }: { nodeId: string; tabId: string | null; onPicked?: (nodeId: string) => void; onFailed: (error: unknown) => void }): Picking {
  const [at, setAt] = useState<string | null>(null);
  const now = useRef<{ tabId: string } | null>(null);

  const stop = () => {
    const pick = now.current;
    if (!pick) return;
    now.current = null;
    setAt(null);
    nativePickCancel(pick.tabId).catch(() => undefined);
  };

  const start = async (tab: string) => {
    const pick = { tabId: tab };
    now.current = pick;
    setAt(tab);
    try {
      const answer = await nativePick(tab);
      // Ended here meanwhile: what comes after all is not wanted any more.
      if (now.current !== pick || "cancelled" in answer) return;
      const picked = pickedOf(answer);
      if (!picked) throw new Error("the element could not be read");
      attachPicked(nodeId, pictureOf(answer), picked);
      onPicked(nodeId);
    } catch (error) {
      if (now.current === pick) onFailed(error);
    } finally {
      if (now.current === pick) {
        now.current = null;
        setAt(null);
      }
    }
  };

  // Another tab, or none in sight: over. So it is when the browser goes from the screen.
  useEffect(() => {
    if (now.current && now.current.tabId !== tabId) stop();
  }, [tabId]);
  useEffect(() => stop, []);

  // The page hears its own Escape through the host; this is for when the app has the keyboard.
  useEffect(() => {
    if (at === null) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      stop();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [at]);

  return { tabId: at, toggle: () => (now.current ? stop() : tabId !== null && void start(tabId)) };
}
