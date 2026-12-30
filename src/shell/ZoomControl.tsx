import { memo } from "react";
import { Minus, Plus } from "lucide-react";
import { canvasStore, useCanvas } from "@/canvas/canvasStore";
import { zoomTo } from "@/canvas/viewActions";
import { stepZoom } from "@/canvas/zoom";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { Hint, IconButton } from "./buttons";
import { shellMessages } from "./messages";

const step = (by: 1 | -1) => zoomTo(stepZoom(canvasStore.getState().view.zoom, by));

/** A step button. It reads the zoom when pressed: the percentage alone is drawn on each frame of a zoom. */
const StepButton = memo(function StepButton({ by }: { by: 1 | -1 }) {
  const t = useMessages(shellMessages).zoom;
  return (
    <IconButton label={by < 0 ? t.out : t.in} hintSide="top" className="size-6" onClick={() => step(by)}>
      {by < 0 ? <Minus /> : <Plus />}
    </IconButton>
  );
});

/**
 * "− 56 % +" at the bottom right; the percentage resets to
 * 100 %, which only its hint says. A 32 px bar of radius 12 holding 24 px
 * controls 4 px in: their radius is 12 − 4 = 8.
 */
export function ZoomControl() {
  const t = useMessages(shellMessages);
  const percent = useCanvas((s) => Math.round(s.view.zoom * 100));

  return (
    <div data-zoom-control="" className="dp-glass-strong pointer-events-auto flex h-8 items-center gap-0.5 rounded-lg px-1">
      <StepButton by={-1} />
      <Hint label={t.zoom.reset}>
        <Button
          variant="ghost"
          size="xs"
          aria-label={`${t.percent(percent)} · ${t.zoom.reset}`}
          className="w-12 px-0 font-mono text-xs font-normal tabular-nums text-dp-text-2 hover:text-dp-text"
          // Enter and Space press with no click count: the keyboard's move lands at once (canvas/viewActions.ts).
          onClick={(e) => zoomTo(1, e.detail === 0 ? "keyboard" : "pointer")}
        >
          {t.percent(percent)}
        </Button>
      </Hint>
      <StepButton by={1} />
    </div>
  );
}
