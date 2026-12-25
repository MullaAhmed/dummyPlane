import { useBarStarts, useNoAgentProgram } from "@/agents/barStarts";
import { Button } from "@/components/ui/button";
import { FUNCTIONS_SHORTCUT } from "@/commands/shortcuts";
import { useMessages } from "@/i18n";
import { keyLabel } from "@/i18n/format";
import { cn } from "@/lib/utils";
import { BOTTOM_BAR_HEIGHT, TOP_ROW_HEIGHT } from "@/shell/layout";
import { projectsStore } from "@/store/projects";
import { canvasMessages } from "./messages";

/** Whether the scene holds nothing on screen: no node, no drawing (a deleted element is not on screen). */
export const isEmptyScene = (elements: readonly { isDeleted: boolean }[]): boolean => elements.every((element) => element.isDeleted);

/**
 * The first empty canvas's invitation: how to start an agent (a line in the command bar where that
 * starts one, `useBarStarts`, else the ring of a right-click and the palette's functions), in two quiet lines, there until the canvas holds something. Text only, under the canvas and
 * out of the pointer's way: a right-click through it still opens the ring. With no agent's program on this PC none can
 * start: it says so, with the one button that stands over the canvas, to Home, where one is installed.
 */
export function EmptyCanvas({ show }: { show: boolean }) {
  const t = useMessages(canvasMessages).empty;
  const starts = useBarStarts();
  const none = useNoAgentProgram();
  if (!show) return null;
  // Centred between the bars (the top row and the command bar's band, `shell/layout.ts`).
  return (
    <div
      data-empty-canvas
      // Over the canvas while it holds a button: the pane under the words is a stacking context of its own.
      className={cn("pointer-events-none absolute inset-0 grid place-items-center text-center", none && "z-10")}
      style={{ paddingTop: TOP_ROW_HEIGHT, paddingBottom: BOTTOM_BAR_HEIGHT }}
    >
      <div className="grid gap-1">
        {none ? (
          <>
            <p className="text-(length:--text-ui) text-dp-text-2">{t.noAgent}</p>
            <Button type="button" variant="outline" size="sm" data-install-agent className="pointer-events-auto justify-self-center" onClick={() => projectsStore.getState().goHome()}>
              {t.install}
            </Button>
          </>
        ) : (
          <>
            <p className="text-(length:--text-ui) text-dp-text-2">{starts ? t.type : t.rightClick}</p>
            <p className="text-(length:--text-ui) text-dp-text-3">{starts ? t.typeOr : t.palette(keyLabel(FUNCTIONS_SHORTCUT))}</p>
          </>
        )}
      </div>
    </div>
  );
}
