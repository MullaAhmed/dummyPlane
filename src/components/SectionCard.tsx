import { useId, type ComponentProps, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/** A list's section head: what it holds, how many in mono, and one quiet thing at its end. The one head of every list and card. */
export function SectionHead({ title, count, end, className, ...rest }: { title: ReactNode; count?: number | string; end?: ReactNode } & Omit<ComponentProps<"h3">, "title">) {
  return (
    <div className={cn("flex min-w-0 items-baseline gap-2", className)}>
      <h3 {...rest} className="min-w-0 truncate text-(length:--text-ui) font-medium text-dp-text">
        {title}
      </h3>
      {count !== undefined && <span className="shrink-0 font-mono text-xs text-dp-text-2 tabular-nums">{count}</span>}
      {end && <span className="ml-auto shrink-0 text-xs text-dp-text-2">{end}</span>}
    </div>
  );
}

/**
 * A card with one job, on glass: its head, then what it holds. Rows inside are `SectionRow`s, a hairline between two;
 * they are flat, never cards in a card.
 */
export function SectionCard({ title, count, end, hint, children, className, ...rest }: { title: ReactNode; count?: number | string; end?: ReactNode; hint?: ReactNode } & Omit<ComponentProps<"section">, "title">) {
  const id = useId();
  return (
    <section {...rest} aria-labelledby={id} className={cn("flex min-w-0 flex-col rounded-xl border border-dp-line bg-dp-card p-4", className)}>
      <SectionHead id={id} title={title} count={count} end={end} />
      {hint && <p className="mt-0.5 text-xs leading-4 text-dp-text-2">{hint}</p>}
      {children}
    </section>
  );
}

/** The rows of a `SectionCard`, a hairline over each. The last gives up its own room below: the card's padding is its foot, as much as over its head. */
export function SectionRows({ className, ...rest }: ComponentProps<"ul">) {
  return <ul {...rest} className={cn("mt-3 flex flex-col divide-y divide-dp-line border-t border-dp-line [&>li:last-child]:min-h-0 [&>li:last-child]:pb-0", className)} />;
}

/** One row: `SectionRows`' item, its height and its gap. */
export function SectionRow({ className, ...rest }: ComponentProps<"li">) {
  return <li {...rest} className={cn("flex min-h-10 min-w-0 items-center gap-2 py-1.5 text-(length:--text-ui)", className)} />;
}
