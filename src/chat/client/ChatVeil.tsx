import { useLayoutEffect, useState } from "react";
import { useStore } from "zustand";
import { clientTiedStore } from "./bridge";
import { chatVeilStore } from "./veil";

/**
 * The veil of a dialog the Chat view's page opened, over what the app draws round the page: its bar, its rail, the side panel,
 * the terminals' dock. The page lays its own over itself, the same colour in the same time (t3/framed.css), so the two read
 * as one over the whole window. It takes no press: the window's buttons stay in reach, and the dialog is the page's.
 */
export function ChatVeil({ open }: { open: boolean }) {
  const veils = useStore(chatVeilStore, (s) => s.veils);
  const tied = useStore(clientTiedStore, (s) => s.tied);
  const [at, setAt] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const shown = open && tied && veils > 0;
  // As they fade out, they are as many as they were.
  const [most, setMost] = useState(1);
  if (veils > 0 && veils !== most) setMost(veils);
  useLayoutEffect(() => {
    const frame = shown ? document.querySelector<HTMLElement>("[data-chat-frame] iframe") : null;
    if (!frame) return;
    const read = () => {
      const { left, top, width, height } = frame.getBoundingClientRect();
      setAt({ left, top, width, height });
    };
    read();
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    watch?.observe(frame);
    window.addEventListener("resize", read);
    return () => {
      watch?.disconnect();
      window.removeEventListener("resize", read);
    };
  }, [shown]);
  if (!open || !at) return null;
  return <div data-chat-veil="" data-open={shown || undefined} aria-hidden style={{ ...at, boxShadow: Array(most).fill("0 0 0 100vmax var(--dp-scrim)").join(", ") }} className="pointer-events-none fixed z-[45] opacity-0 transition-opacity duration-(--dp-dur) ease-(--dp-ease-out) data-open:opacity-100 starting:opacity-0" />;
}
