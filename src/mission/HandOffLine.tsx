import { CornerDownRight, CornerUpRight, TriangleAlert } from "lucide-react";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { atHandOffLimit, laneOfAgent } from "./laneRows";
import { handOffChain } from "./lanes";
import { missionMessages } from "./messages";
import type { HandOffRecord, Mission } from "./mission";

/**
 * A task's last hand-off, under its title (docs/design/fleets.md, "Hand-off inside the team"): in the lane it landed in
 * ("in"), who handed it, from which lane and why; in the lane it left ("out"), where it went and why. A task handed on as
 * many times as one may be (`MAX_HANDOFFS`) has its whole way written out; while it waits (`waiting`), it says in the wait
 * tone that the next move is the Manager's. Nothing for a task nobody handed on.
 */
export function HandOffLine({ mission, handoffs, direction, waiting = false, className }: { mission?: Mission; handoffs: readonly HandOffRecord[] | undefined; direction: "in" | "out"; waiting?: boolean; className?: string }) {
  const t = useMessages(missionMessages).handOff;
  const last = handoffs?.[handoffs.length - 1];
  if (!handoffs || !last) return null;
  const from = mission && laneOfAgent(mission, last.from);
  const text = direction === "out" ? t.out(last.to, last.why) : t.in(last.from, from, last.why);
  const Mark = direction === "out" ? CornerUpRight : CornerDownRight;
  const limit = direction === "in" && atHandOffLimit(handoffs);
  return (
    <div data-hand-off={direction} className={cn("flex min-w-0 flex-col gap-0.5", className)}>
      {limit && waiting && (
        <p data-hand-off-limit className="flex items-start gap-1 text-dp-wait">
          <TriangleAlert aria-hidden className="mt-0.5 size-3 shrink-0" />
          <span className="min-w-0">{t.limit(handoffs.length)}</span>
        </p>
      )}
      <p className="flex min-w-0 items-center gap-1 text-dp-text-2">
        <Mark aria-hidden className="size-3 shrink-0 text-dp-text-3" />
        {/* Cut at the line's end, its whole text the native title of what truncates (docs/design-system.md, Hints). */}
        <span className="min-w-0 truncate" title={text}>
          {text}
        </span>
      </p>
      {limit && (
        <p data-hand-off-chain className="truncate text-dp-text-3" title={handOffChain(handoffs)}>
          {handOffChain(handoffs)}
        </p>
      )}
    </div>
  );
}
