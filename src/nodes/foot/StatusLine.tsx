import { Fragment, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { StatusDot, type DotState } from "../terminal/StatusDot";

/**
 * The first line of a node's foot, an agent's or a Fleet's mission:
 * the status dot, where it stands in a word, then quiet facts ("4 min",
 * "from Atlas"), then what sits at the end of the line (one quiet action, or
 * meta). One text run, so a narrow node cuts the facts before the state.
 */
export function StatusLine(props: {
  dot: DotState;
  label: string;
  /** The label's tooltip: an error's message. */
  title?: string;
  /** Texts, or an element for a fact with an icon or a hint of its own (an agent's worktree). */
  facts?: readonly (ReactNode | false | null | undefined)[];
  end?: ReactNode;
  /** A button that goes on from the state, right beside its word: never cut. */
  action?: ReactNode;
  className?: string;
  /** The state's word: the mission panel's reads at the UI step, medium (its status is what its decision is about). */
  labelClassName?: string;
}) {
  const { dot, label, title, facts = [], end, action, className, labelClassName } = props;
  const shown = facts.filter((fact) => fact !== null && fact !== undefined && fact !== false && fact !== "");
  return (
    <div data-status-line className={cn("flex h-8 min-w-0 items-center gap-2 px-3 dp-chrome-text", className)}>
      <StatusDot state={dot} />
      <span className="min-w-0 truncate tabular-nums">
        <span title={title} className={cn("text-dp-text", labelClassName)}>
          {label}
        </span>
        {shown.length > 0 && (
          <span className="text-dp-text-2">
            {shown.map((fact, index) => (
              <Fragment key={index}>
                {" · "}
                {fact}
              </Fragment>
            ))}
          </span>
        )}
      </span>
      {action && <span className="shrink-0">{action}</span>}
      {end && <div className="ml-auto flex shrink-0 items-center gap-2">{end}</div>}
    </div>
  );
}
