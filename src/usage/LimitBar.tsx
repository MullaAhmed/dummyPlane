import { BUDGET_COLOR } from "@/canvas/overlay/timeline";
import { cn } from "@/lib/utils";
import { limitTone } from "./usage";

/** How much of a limit is used, as a line that fills: grey, orange from 70 %, red from 90 %. The figure beside it says it in words. */
export function LimitBar({ usedPercent, className }: { usedPercent: number; className?: string }) {
  const tone = limitTone(usedPercent);
  return (
    <span aria-hidden data-tone={tone} className={cn("block overflow-hidden rounded-full bg-dp-line", className)}>
      <span className="block h-full rounded-full" style={{ width: `${Math.max(0, Math.min(100, usedPercent))}%`, backgroundColor: BUDGET_COLOR[tone] }} />
    </span>
  );
}
