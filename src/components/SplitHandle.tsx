import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { cn } from "@/lib/utils";
import { clampSplit, setSplit, sizeForKey, splitStore, type SplitBounds } from "@/lib/split";

interface Props {
  /** The column's name: its size is kept under it (`@/lib/split`). */
  splitKey: string;
  /** `x` between two columns, `y` between a pane and the one under it. */
  axis: "x" | "y";
  /** 1 when the handle stands on the column's far edge (its right, its bottom), -1 on its near edge. */
  grow: 1 | -1;
  label: string;
  /** What the column is now and what it may be: read when a drag starts or a key is pressed, not on every render. */
  measure: () => SplitBounds & { size: number };
  /** Where it stands: the owner places it on the edge (`absolute`, in a `relative` parent) and keeps the column's size from `useSplitSize`. */
  className?: string;
}

/**
 * The edge of a column, made to be dragged: at least 8 px to grab, a line on hover, focus and drag, the pointer kept
 * with it from its press to its release, and the arrow keys (Shift for more, Home and End for the limits; Enter or a
 * double click gives the column its own size back). It only says the size: the owner applies it.
 */
export function SplitHandle({ splitKey, axis, grow, label, measure, className }: Props) {
  const start = useRef<{ at: number; size: number; bounds: SplitBounds } | null>(null);
  const [now, setNow] = useState<(SplitBounds & { size: number }) | null>(null);
  const vertical = axis === "x";
  const read = () => {
    const measured = measure();
    setNow(measured);
    return measured;
  };
  const end = (event: PointerEvent<HTMLElement>) => {
    if (!start.current) return;
    start.current = null;
    const el = event.currentTarget;
    try {
      if (el.hasPointerCapture(event.pointerId)) el.releasePointerCapture(event.pointerId);
    } catch {
      // Already gone.
    }
    document.body.style.removeProperty("cursor");
    document.body.style.removeProperty("user-select");
    const size = splitStore.getState().sizes[splitKey];
    splitStore.setState({ dragging: null });
    // The frames of the drag kept nothing; the end does.
    if (size !== undefined) setSplit(splitKey, size);
  };
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={vertical ? "vertical" : "horizontal"}
      aria-valuenow={now ? Math.round(now.size) : undefined}
      aria-valuemin={now ? Math.round(now.min) : undefined}
      aria-valuemax={now ? Math.round(now.max) : undefined}
      data-split={splitKey}
      onFocus={read}
      onPointerDown={(event: PointerEvent<HTMLElement>) => {
        if (event.button !== 0 || start.current) return;
        const measured = read();
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // Without capture the drag still follows the handle's own events.
        }
        event.preventDefault();
        start.current = { at: vertical ? event.clientX : event.clientY, size: measured.size, bounds: measured };
        splitStore.setState({ dragging: splitKey });
        document.body.style.cursor = vertical ? "col-resize" : "row-resize";
        document.body.style.userSelect = "none";
      }}
      onPointerMove={(event: PointerEvent<HTMLElement>) => {
        const from = start.current;
        if (!from) return;
        const delta = (vertical ? event.clientX : event.clientY) - from.at;
        // Not kept in the storage on every frame: the end keeps it.
        setSplit(splitKey, clampSplit(from.size + delta * grow, from.bounds), false);
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={() => setSplit(splitKey, null)}
      onKeyDown={(event: KeyboardEvent<HTMLElement>) => {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.key === "Enter") {
          event.preventDefault();
          setSplit(splitKey, null);
          setNow(null);
          return;
        }
        const measured = read();
        const size = sizeForKey(event.key, measured.size, measured, axis, grow, event.shiftKey);
        if (size === null) return;
        event.preventDefault();
        setSplit(splitKey, size);
        setNow({ ...measured, size });
      }}
      className={cn(
        "group z-30 touch-none select-none outline-none",
        vertical ? "absolute inset-y-0 w-3 cursor-col-resize" : "absolute inset-x-0 h-2 cursor-row-resize",
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute rounded-full bg-transparent transition-colors duration-(--dp-dur-fast) ease-(--dp-ease-out) group-hover:bg-dp-accent/50 group-focus-visible:bg-dp-accent/70 group-active:bg-dp-accent/70",
          vertical ? "inset-y-0 left-1/2 w-0.5 -translate-x-1/2" : "inset-x-0 top-1/2 h-0.5 -translate-y-1/2",
        )}
      />
    </div>
  );
}
