import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/** A card's body: the wheel scrolls it while it has more to show, and pans the canvas otherwise. `atEnd`: it shows its end. */
export function Scroller({ className, atEnd = false, children }: { className?: string; atEnd?: boolean; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  // A chat is read from its end: what comes is shown, unless the person scrolled up.
  useLayoutEffect(() => {
    if (atEnd && stuck.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [atEnd, children]);
  // Only one that has more to show takes the pointer (follower.css): a drag on any other moves the canvas.
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const read = () => element.toggleAttribute("data-scrolls", element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth + 1);
    read();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(read);
    observer.observe(element);
    for (const child of element.children) observer.observe(child);
    return () => observer.disconnect();
  }, [children]);
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    // On the element itself: Excalidraw listens below React's root.
    const listener = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) return;
      if (element.scrollHeight > element.clientHeight || element.scrollWidth > element.clientWidth) event.stopPropagation();
    };
    element.addEventListener("wheel", listener);
    return () => element.removeEventListener("wheel", listener);
  }, []);
  return (
    <div
      ref={box}
      onScroll={({ currentTarget: { scrollHeight, scrollTop, clientHeight } }) => (stuck.current = scrollHeight - scrollTop - clientHeight < 24)}
      className={cn("min-h-0 flex-1 overflow-auto select-text", className)}>
      {children}
    </div>
  );
}
