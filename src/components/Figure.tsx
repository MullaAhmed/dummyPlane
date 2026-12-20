import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** "1.9 GB" as its number and its unit; a text with no unit is all number. */
export function splitFigure(text: string): { value: string; unit: string | null } {
  const at = text.indexOf(" ");
  return at < 0 ? { value: text, unit: null } : { value: text.slice(0, at), unit: text.slice(at + 1) };
}

/**
 * One figure to read at a glance: large, in the mono face, its unit small beside it, what it counts under it. `text` is
 * the figure as the app writes it elsewhere ("1.9 GB", "5"); null is not known, drawn as a dash and never as 0.
 */
export function Figure({ text, label, children, className, ...rest }: { text: string | null; label: ReactNode; children?: ReactNode; className?: string; "data-figure"?: string }) {
  const { value, unit } = splitFigure(text ?? "—");
  return (
    <div {...rest} className={cn("flex min-w-0 flex-col gap-1", className)}>
      <p className="flex items-baseline gap-1 font-mono tabular-nums">
        <span className={cn("text-3xl leading-9", text === null ? "text-dp-text-3" : "text-dp-text")}>{value}</span>
        {unit && <span className="text-xs text-dp-text-2">{unit}</span>}
      </p>
      <p className="text-xs leading-4 text-dp-text-2">{label}</p>
      {children}
    </div>
  );
}
