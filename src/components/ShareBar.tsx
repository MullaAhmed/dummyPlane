import { cn } from "@/lib/utils";

/** A part's ink: the state colours where it stands for a state, else a step of the palette's ink, the first the strongest. */
export type ShareTone = "wait" | "ok" | "danger" | 0 | 1 | 2 | 3 | 4;

const FILL: Record<ShareTone, string> = {
  wait: "bg-dp-wait-mark",
  ok: "bg-dp-ok-mark",
  danger: "bg-dp-danger-mark",
  0: "bg-dp-text",
  1: "bg-dp-text/70",
  2: "bg-dp-text/50",
  3: "bg-dp-text/35",
  4: "bg-dp-text/25",
};

/** The ink of the part at `index` of a list read from the largest: past the last step they share it. */
export const shareStep = (index: number): ShareTone => Math.min(index, 4) as ShareTone;

/** The key of a part, beside its words: a small square, never a dot, which is an agent's mark. */
export function ShareKey({ tone, className }: { tone: ShareTone; className?: string }) {
  return <span aria-hidden className={cn("size-2 shrink-0 rounded-xs", FILL[tone], className)} />;
}

/**
 * Where a whole went: one thin bar, a segment per part, as wide as its share. It repeats what the rows or the words
 * beside it say, so it is hidden from screen readers. A part of nothing is left out; a small one keeps 3px.
 */
export function ShareBar({ parts, className }: { parts: readonly { key: string; value: number; tone: ShareTone }[]; className?: string }) {
  const shown = parts.filter((part) => part.value > 0);
  if (shown.length === 0) return <span aria-hidden data-share-bar="empty" className={cn("block h-1.5 w-full rounded-xs bg-dp-hover", className)} />;
  return (
    <span aria-hidden data-share-bar="" className={cn("flex h-1.5 w-full gap-0.5", className)}>
      {shown.map((part) => (
        <span key={part.key} data-share={part.key} className={cn("min-w-[3px] rounded-xs", FILL[part.tone])} style={{ flexGrow: part.value, flexBasis: 0 }} />
      ))}
    </span>
  );
}
