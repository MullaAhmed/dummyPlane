import { useEffect, type RefObject } from "react";
import { forwardWheel } from "@/agents/linkOverlay";

/** A card over the canvas takes the wheel itself, and Excalidraw moves only for a wheel aimed at its canvas: it is handed there. */
export function useCanvasWheel(card: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const element = card.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      event.stopPropagation();
      forwardWheel(event);
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [card]);
}
