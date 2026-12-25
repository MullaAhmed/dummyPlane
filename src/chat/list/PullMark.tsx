import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { Hint } from "@/shell/buttons";
import { STATE_MARKS } from "../beside/pulls/marks";
import { pullsMessages } from "../beside/pulls/messages";
import type { RowPull } from "./rowPull";

/** A row's pull request: its state as a shape, its number, and the state's word where there is a line for it. */
export function PullMark({ pull: { number, state, others }, word = false, className }: { pull: RowPull; word?: boolean; className?: string }) {
  const t = useMessages(pullsMessages);
  const { Icon, className: colour } = STATE_MARKS[state];
  return (
    <Hint label={t.rowTitle(number, t.states[state])}>
      <span data-row-pull="" className={cn("flex shrink-0 items-center gap-1 text-xs text-dp-text-2", className)}>
        <Icon aria-hidden className={cn("size-3", colour)} />
        <span className="sr-only">{t.pull}</span>
        <span className="tabular-nums">{t.number(number)}</span>
        <span className={word ? undefined : "sr-only"}>{t.states[state]}</span>
        {others > 0 && <span className="tabular-nums">{t.others(others)}</span>}
      </span>
    </Hint>
  );
}
