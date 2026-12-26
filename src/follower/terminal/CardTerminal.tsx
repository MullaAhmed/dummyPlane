import { useEffect, useRef, useState } from "react";
import { canvasStore } from "@/canvas/canvasStore";
import { createFitScheduler, ZOOM_SETTLE_MS } from "@/nodes/terminal/fitScheduler";
import { followerMessages } from "../messages";
import { createScreen, type ScreenState } from "./xtermScreen";

const t = followerMessages.terminal;

/** A canvas moved past a terminal and back does not have the PC send its whole screen twice. */
const LEAVES_MS = 1_000;

/**
 * An agent's terminal on its card, to watch: the PC sends it only while the card is on the screen, its letters large enough
 * to read and the page looked at. It takes no key: the person types in the one opened large, where they see all of it.
 */
export function CardTerminal({ nodeId, name }: { nodeId: string; name: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<ScreenState | null>(null);
  useEffect(() => {
    const host = box.current;
    if (!host) return;
    let small = false;
    let seen = false;
    let leaving: ReturnType<typeof setTimeout> | undefined;
    const screen = createScreen({
      nodeId,
      types: false,
      onState: (now) => {
        setState(now);
        if (now.small === small) return;
        small = now.small;
        look();
      },
    });
    function look() {
      clearTimeout(leaving);
      if (seen && !small && document.visibilityState === "visible") screen.attach(true);
      else leaving = setTimeout(() => screen.attach(false), LEAVES_MS);
    }
    screen.mount(host);
    const layout = () => screen.layout(host.clientWidth, host.clientHeight, canvasStore.getState().view.zoom);
    layout();
    const onResize = createFitScheduler(layout);
    const onZoom = createFitScheduler(layout, ZOOM_SETTLE_MS);
    const sizes = new ResizeObserver(onResize.schedule);
    sizes.observe(host);
    const views = new IntersectionObserver((entries) => {
      seen = entries[entries.length - 1].isIntersecting;
      look();
    });
    views.observe(host);
    const unzoom = canvasStore.subscribe((now, before) => {
      if (now.view.zoom !== before.view.zoom) onZoom.schedule();
    });
    document.addEventListener("visibilitychange", look);
    return () => {
      clearTimeout(leaving);
      sizes.disconnect();
      views.disconnect();
      unzoom();
      onResize.cancel();
      onZoom.cancel();
      document.removeEventListener("visibilitychange", look);
      screen.dispose();
    };
  }, [nodeId]);
  const note = !state || state.shows === "waiting" ? t.waiting : state.shows === "ended" ? t.ended : state.small ? t.small : null;
  return (
    <div role="img" aria-label={t.of(name)} data-terminal-body="" className="relative min-h-0 flex-1 overflow-hidden px-2 py-1.5">
      {/* None of it takes the keyboard here. */}
      <div ref={box} inert className={note ? "relative h-full opacity-0" : "relative h-full"} />
      {note && <p className="absolute inset-0 grid place-items-center p-4 text-center text-(length:--text-ui) text-dp-text-2">{note}</p>}
    </div>
  );
}
