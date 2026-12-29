import { useLayoutEffect, useRef } from "react";
import { useStore } from "zustand";
import { clientTiedStore } from "./bridge";
import { chatGroundStore } from "./ground";

/**
 * The background under the Chat view's frame, over the whole window: the pixels the page draws too (`./ground.ts`). The bar,
 * the rail, the side panel and the terminals' dock lie clear on it (index.css, `[data-chat-ground]`), so that they and the
 * page are one surface. From when the page is on screen until the view leaves: before and after, each is a pane of its own.
 */
export function ChatGround({ open }: { open: boolean }) {
  const ground = useStore(chatGroundStore, (s) => s.ground);
  const tied = useStore(clientTiedStore, (s) => s.tied);
  const canvas = useRef<HTMLCanvasElement>(null);
  const shown = open && tied ? ground : null;
  useLayoutEffect(() => {
    if (shown) canvas.current?.getContext("2d")?.putImageData(new ImageData(shown.pixels, shown.width, shown.height), 0, 0);
  }, [shown]);
  if (!shown) return null;
  const { x, y, width, height } = shown.box;
  return <canvas ref={canvas} data-chat-ground="" aria-hidden width={shown.width} height={shown.height} style={{ left: x, top: y, width, height }} className="pointer-events-none absolute z-[19] max-w-none" />;
}
