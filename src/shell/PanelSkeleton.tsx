import { useGrace } from "@/components/EmptyState";

/** The bars' widths, a few rows of different lengths: a list, then a page. Static: nothing here moves. */
const TREE = ["w-3/5", "w-4/5", "w-2/5", "w-3/4", "w-1/2", "w-2/3"];
const PAGE = ["w-1/3", "w-full", "w-11/12", "w-4/5", "w-full", "w-3/5", "w-5/6"];

function Bars({ widths }: { widths: string[] }) {
  return widths.map((width, i) => <span key={i} className={`h-3 rounded-sm bg-dp-hover ${width}`} />);
}

/**
 * What stands where a lazy workspace (Code Studio, Notes) will be until it arrives: a list and a page with quiet bars for
 * their rows, parted by a hairline, in the docked frame that is their pane (ProjectView), instead of bare glass. It waits
 * `GRACE_MS` before it draws, so a module already loaded shows nothing, and it does not animate (the dot is the one thing
 * that does).
 */
export function PanelSkeleton({ label }: { label: string }) {
  const late = useGrace();
  return (
    <div role="status" aria-label={label} aria-busy="true" className="flex min-w-0 flex-1">
      {late && (
        <>
          <div aria-hidden className="flex w-64 shrink-0 flex-col gap-3 border-r border-dp-line p-4 pt-16">
            <Bars widths={TREE} />
          </div>
          <div aria-hidden className="flex min-w-0 flex-1 flex-col gap-3 p-6 pt-16">
            <Bars widths={PAGE} />
          </div>
        </>
      )}
    </div>
  );
}
