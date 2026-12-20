import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Text to be read whole: a command, what it printed. It scrolls, and is never cut. */
export function Code({ children, quiet = false }: { children: ReactNode; quiet?: boolean }) {
  return (
    <code
      tabIndex={0}
      className={cn(
        "block max-h-40 shrink-0 overflow-y-auto rounded-md border border-dp-line bg-dp-field px-2.5 py-2 font-mono text-xs leading-5 break-words whitespace-pre-wrap text-dp-text outline-none select-text focus-visible:ring-2 focus-visible:ring-dp-accent/70",
        quiet && "text-dp-text-2",
      )}
    >
      {children}
    </code>
  );
}
