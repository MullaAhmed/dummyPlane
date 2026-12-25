import { useRef, type CSSProperties, type RefObject } from "react";
import { fadeStyle, useEdges } from "@/lib/scrollEdges";

/** A scrolling part of a card: what to put on it, whether it holds more than it shows, and whether some of that is below. */
export interface Cut<T extends HTMLElement> {
  ref: RefObject<T | null>;
  style: CSSProperties | undefined;
  /** It scrolls at all. */
  cut: boolean;
  /** Something lies below what shows. */
  below: boolean;
}

/** Follows a scrolling part, read again when `watch` changes: it fades at each edge that cuts it, so that a clean end is the end. */
export function useCut<T extends HTMLElement>(watch: unknown): Cut<T> {
  const ref = useRef<T>(null);
  const edges = useEdges(ref, ref, watch);
  return { ref, style: fadeStyle(edges), cut: edges.top || edges.bottom, below: edges.bottom };
}
