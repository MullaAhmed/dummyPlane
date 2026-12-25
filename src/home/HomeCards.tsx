import type { ComponentProps } from "react";
import { SectionCard, SectionRow, SectionRows } from "@/components/SectionCard";
import { useMessages } from "@/i18n";
import { formatClock } from "@/i18n/format";
import { cn } from "@/lib/utils";
import { StatusDot } from "@/nodes/terminal/StatusDot";
import { openNotification } from "@/notifications/go";
import type { Finish } from "./homeView";
import { homeMessages } from "./messages";

/** A row that goes somewhere: the whole of it is the button, its fill the only thing that changes under the pointer. */
function GoRow({ children, className, ...rest }: ComponentProps<"button">) {
  return (
    <SectionRow className="py-1">
      <button
        type="button"
        {...rest}
        className={cn(
          "-mx-1.5 flex w-[calc(100%+0.75rem)] min-w-0 cursor-pointer flex-wrap items-center gap-x-2 rounded-md px-1.5 py-1 text-left outline-none hover:bg-dp-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-dp-accent/70",
          className,
        )}
      >
        {children}
      </button>
    </SectionRow>
  );
}

export function DoneTodayCard({ finishes }: { finishes: readonly Finish[] }) {
  const t = useMessages(homeMessages).doneToday;
  const now = Date.now();
  return (
    <SectionCard data-home-card="done-today" title={t.title} count={finishes.length}>
      <SectionRows>
        {finishes.map(({ entry, name, projectName }) => (
          <GoRow key={entry.id} data-finish={entry.id} onClick={() => void openNotification(entry)}>
            <StatusDot state="done" />
            <span className="max-w-[55%] shrink-0 truncate font-medium text-dp-text">{name}</span>
            <span className="min-w-0 flex-1 basis-14 truncate text-xs text-dp-text-2">{projectName}</span>
            <span className="ml-auto shrink-0 font-mono text-xs text-dp-text-2 tabular-nums">{formatClock(entry.at, now)}</span>
            {/* Under the name, past the mark. */}
            {entry.description && <span className="w-full truncate pl-4 text-xs text-dp-text-2">{entry.description}</span>}
          </GoRow>
        ))}
      </SectionRows>
    </SectionCard>
  );
}
