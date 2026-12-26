import { useRef, type ComponentProps } from "react";
import { SplitHandle } from "@/components/SplitHandle";
import { useSplitSize } from "@/lib/split";
import { cn } from "@/lib/utils";

/** What a page's side column starts at, and the least it keeps. */
export const SIDE_WIDTH = 256;
export const SIDE_MIN = 200;

/** The most a side column takes of the row it is in: half, as its `max-w` says. */
export const sideMost = (row: number) => Math.max(SIDE_MIN, Math.floor(row / 2));

/**
 * The column at the left of a page in the docked frame (the Code page's tree, its changed files): behind a hairline, its
 * right edge dragged to size it. Its width is kept under `splitKey`: columns with one name keep one width.
 */
export function SideColumn({ splitKey, label, className, children, ...props }: ComponentProps<"aside"> & { splitKey: string; label: string }) {
  const column = useRef<HTMLElement>(null);
  const width = useSplitSize(splitKey) ?? SIDE_WIDTH;
  return (
    <aside ref={column} {...props} style={{ width }} className={cn("relative flex max-w-[50%] shrink-0 flex-col border-r border-dp-line", className)}>
      {children}
      <SplitHandle
        splitKey={splitKey}
        axis="x"
        grow={1}
        label={label}
        measure={() => ({ size: column.current?.getBoundingClientRect().width ?? SIDE_WIDTH, min: SIDE_MIN, max: sideMost(column.current?.parentElement?.clientWidth ?? 0) })}
        className="-right-1.5 z-10"
      />
    </aside>
  );
}
