import { useEffect, useState, type CSSProperties, type RefObject } from "react";

/**
 * How far the fade reaches into the body at a cut. The top one is short: it sits under the header's line, where a sticky table
 * head stands. The bottom one is long enough to read as a fade on a tall bright mark (a bar of a chart cut at the edge looked
 * like a hard clip at 12 px).
 */
export const FADE_TOP_PX = 12;
export const FADE_BOTTOM_PX = 28;

export interface Edges {
  /** The body is scrolled: content lies above its top edge. */
  top: boolean;
  /** More lies below its bottom edge. */
  bottom: boolean;
}

/** The mask that fades the body at the edges where content is cut; none when nothing is cut. */
export function fadeStyle({ top, bottom }: Edges): CSSProperties | undefined {
  if (!top && !bottom) return undefined;
  const image = `linear-gradient(to bottom, ${top ? `transparent 0, #000 ${FADE_TOP_PX}px` : "#000 0"}, ${bottom ? `#000 calc(100% - ${FADE_BOTTOM_PX}px), transparent 100%` : "#000 100%"})`;
  return { maskImage: image, WebkitMaskImage: image };
}

/** Which edges of the scroller `body` cut content, read as it scrolls and as it, or what is in it (`inside`), changes size. */
export function useEdges(body: RefObject<HTMLElement | null>, inside: RefObject<HTMLElement | null>, watch: unknown): Edges {
  const [edges, setEdges] = useState<Edges>({ top: false, bottom: false });
  useEffect(() => {
    const element = body.current;
    if (!element) return;
    const read = () => {
      const next = { top: element.scrollTop > 1, bottom: element.scrollTop + element.clientHeight < element.scrollHeight - 1 };
      setEdges((was) => (was.top === next.top && was.bottom === next.bottom ? was : next));
    };
    read();
    element.addEventListener("scroll", read, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    observer?.observe(element);
    if (inside.current) observer?.observe(inside.current);
    return () => {
      element.removeEventListener("scroll", read);
      observer?.disconnect();
    };
  }, [body, inside, watch]);
  return edges;
}
