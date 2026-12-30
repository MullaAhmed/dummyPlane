import type { CSSProperties, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { DOCK_TOP } from "@/shell/layout";

/** What every view over the canvas stands in: the window's docked frame under the flush bar, with no rail at its right (src/index.css). */
export const DOCK_FRAME = { "data-dock-frame": "", style: { "--dp-dock-top": `${DOCK_TOP}px`, "--dp-dock-right": "0px" } as CSSProperties };

/** A page over the canvas: a list beside what is picked in it, everything under the bar. */
export function Page({ list, listLabel, children }: { list: ReactNode; listLabel: string; children: ReactNode }) {
  return (
    <div {...DOCK_FRAME} className="dp-glass-strong">
      <nav aria-label={listLabel} className="flex w-72 shrink-0 flex-col border-r border-dp-line">
        {list}
      </nav>
      <div className="flex min-w-0 flex-1 flex-col">{children}</div>
    </div>
  );
}

/** A row of a list, pressed to show what it names. */
export function ListRow({ on, onClick, title, depth = 0, children }: { on?: boolean; onClick: () => void; title?: string; depth?: number; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-current={on ? "true" : undefined}
      title={title}
      onClick={onClick}
      style={depth > 0 ? { paddingLeft: 8 + depth * 14 } : undefined}
      className={cn("flex h-7 w-full min-w-0 shrink-0 items-center gap-1.5 rounded-md px-2 text-left text-(length:--text-ui) text-dp-text outline-none hover:bg-dp-hover focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:ring-inset", on && "bg-dp-pill-on")}
    >
      {children}
    </button>
  );
}

export const PaneNote = ({ children }: { children: ReactNode }) => <div className="grid min-h-0 flex-1 place-items-center p-6 text-center text-(length:--text-ui) text-dp-text-2">{children}</div>;
export const PaneHead = ({ children }: { children: ReactNode }) => <header className="flex h-11 shrink-0 items-center gap-2 border-b border-dp-line px-4 text-(length:--text-ui)">{children}</header>;
