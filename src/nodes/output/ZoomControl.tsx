import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { HEADER_ICON, HeaderButton } from "@/nodes/terminal/NodeHeader";
import { outputMessages } from "./messages";
import { clampZoom, OUTPUT_ZOOM, OUTPUT_ZOOM_DEFAULT, stepZoom, wheelZoom, zoomPercent } from "./zoom";

/*
 * The zoom of an output's own content (./zoom.ts), as its node (./OutputNode.tsx) and its tab (./OutputWorkspace.tsx) draw it:
 * a control for the header, the box the content is drawn in, and the wheel.
 */

/** A step button is a little smaller than the header's other icons, so the three controls take the room of two. */
const STEP = "size-6 aria-disabled:opacity-40 aria-disabled:hover:bg-transparent";

/**
 * "− 100% +": the content's zoom, in the header. The percentage is a button too: it gives 100 % back. A button at a limit is
 * `aria-disabled`, not `disabled`: a disabled button of a node's chrome is a place to drag the node by (canvas/liveControls.ts).
 * `className` replaces the group's display (a node's header hides it by the node's own width: WIDE_ONLY).
 */
export function ZoomControl({ zoom, onZoom, className }: { zoom: number; onZoom: (value: number) => void; className?: string }) {
  const t = useMessages(outputMessages);
  const percent = zoomPercent(zoom);
  const atMin = zoom <= OUTPUT_ZOOM.min;
  const atMax = zoom >= OUTPUT_ZOOM.max;
  return (
    <div role="group" aria-label={t.zoom} data-output-zoom-control className={cn("items-center gap-0.5", className ?? "flex")}>
      <HeaderButton label={t.zoomOut} aria-disabled={atMin || undefined} data-output-step="out" onClick={() => !atMin && onZoom(stepZoom(zoom, -1))} className={STEP}>
        <Minus className="size-3.5" />
      </HeaderButton>
      <Tooltip>
        <TooltipTrigger asChild>
          {/* Tabular figures in a width of the number's own font (`ch`: the chrome's text grows against a zoomed-out canvas, up to 21 px, and "200%" has to fit it): the title beside it does not move as the number changes. */}
          <Button type="button" variant="ghost" size="xs" aria-label={t.zoomNow(percent)} data-output-zoom-reset onClick={() => onZoom(OUTPUT_ZOOM_DEFAULT)} className={cn(HEADER_ICON, "px-1 tabular-nums")}>
            <span className="dp-chrome-text inline-block min-w-[4.5ch] text-center">{percent}%</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={6}>
          {t.zoomNow(percent)}
        </TooltipContent>
      </Tooltip>
      <HeaderButton label={t.zoomIn} aria-disabled={atMax || undefined} data-output-step="in" onClick={() => !atMax && onZoom(stepZoom(zoom, 1))} className={STEP}>
        <Plus className="size-3.5" />
      </HeaderButton>
    </div>
  );
}

/**
 * The box an output's content is drawn in, at `zoom`. CSS `zoom`, not a scale: the content is laid out again at the width the box
 * has (a table folds into the narrower room, or spreads into the wider), and the box is as tall as the zoomed content. Its parent
 * is never zoomed, so what measures the content there (`./fitHeight.ts`) reads the node's own pixels, whatever `offsetHeight`
 * means on a zoomed element.
 */
export function ZoomBox({ zoom, children }: { zoom: number; children: ReactNode }) {
  return (
    <div data-output-zoom={zoom} style={zoom === OUTPUT_ZOOM_DEFAULT ? undefined : { zoom }}>
      {children}
    </div>
  );
}

/**
 * Ctrl+wheel (Cmd on a Mac, and a trackpad's pinch, which arrives as one) over `target` zooms the output's content, while `takes()` says
 * this output is the one to ask (read when the wheel turns). Heard on the document, in the capture phase, as canvas/liveControls.ts
 * hears the wheel: an output that is selected but not the active node has `pointer-events: none` (Excalidraw keeps the pointer from
 * it), so the wheel never reaches its body, and is found by where the pointer is. Something above it (a menu, a dialog: outside the
 * canvas) keeps its wheel. The event is cancelled and stopped, so neither Excalidraw nor the webview's page zoom takes it, at a
 * limit too.
 *
 * The zoom moves by the delta (`wheelZoom`): the exact value is kept between events, since a pinch's deltas are a pixel or two and
 * the payload keeps a hundredth.
 */
export function useZoomWheel(target: RefObject<HTMLElement | null>, zoom: () => number, setZoom: (value: number) => void, takes: () => boolean) {
  // Read as the wheel turns, not as the last render drew it: two events of a frame come before the next render.
  const latest = useRef({ zoom, setZoom, takes });
  latest.current = { zoom, setZoom, takes };
  const exact = useRef<number | null>(null);
  useEffect(() => {
    const onWheel = (event: WheelEvent) => {
      const element = target.current;
      if (!element || (!event.ctrlKey && !event.metaKey) || !latest.current.takes()) return;
      const hit = event.target instanceof Node ? event.target : null;
      if (!hit) return;
      // Over its content, or over the canvas where the content is (an output that is not the active node does not take the pointer).
      if (!element.contains(hit)) {
        const scope = element.closest(".excalidraw") ?? element;
        const box = element.getBoundingClientRect();
        const over = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
        if (!over || !scope.contains(hit)) return;
      }
      event.preventDefault();
      event.stopPropagation();
      const { zoom: read, setZoom: set } = latest.current;
      const current = read();
      const base = exact.current !== null && clampZoom(exact.current) === current ? exact.current : current;
      const next = wheelZoom(base, event.deltaY, event.deltaMode);
      exact.current = next;
      set(clampZoom(next));
    };
    document.addEventListener("wheel", onWheel, { capture: true, passive: false });
    return () => document.removeEventListener("wheel", onWheel, true);
  }, [target]);
}
