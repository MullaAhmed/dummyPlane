import { useBarStarts } from "@/agents/barStarts";
import { FUNCTIONS_SHORTCUT } from "@/commands/shortcuts";
import { useMessages } from "@/i18n";
import { keyLabel } from "@/i18n/format";
import { BOTTOM_BAR_HEIGHT, TOP_ROW_HEIGHT } from "@/shell/layout";
import { canvasMessages } from "./messages";

/** Whether the scene holds nothing on screen: no node, no drawing (a deleted element is not on screen). */
export const isEmptyScene = (elements: readonly { isDeleted: boolean }[]): boolean => elements.every((element) => element.isDeleted);

/**
 * The first empty canvas's invitation: how to start an agent (a line in the command bar where that
 * starts one, `useBarStarts`, else the ring of a right-click and the palette's functions), in two quiet lines, there until the canvas holds something. Text only, under the canvas and
 * out of the pointer's way: a right-click through it still opens the ring.
 */
export function EmptyCanvas({ show }: { show: boolean }) {
  const t = useMessages(canvasMessages).empty;
  const starts = useBarStarts();
  if (!show) return null;
  // Centred between the bars (the top row and the command bar's band, `shell/layout.ts`).
  return (
    <div
      data-empty-canvas
      className="pointer-events-none absolute inset-0 grid place-items-center text-center"
      style={{ paddingTop: TOP_ROW_HEIGHT, paddingBottom: BOTTOM_BAR_HEIGHT }}
    >
      <div className="grid gap-1">
        <p className="text-(length:--text-ui) text-dp-text-2">{starts ? t.type : t.rightClick}</p>
        <p className="text-(length:--text-ui) text-dp-text-3">{starts ? t.typeOr : t.palette(keyLabel(FUNCTIONS_SHORTCUT))}</p>
      </div>
    </div>
  );
}
