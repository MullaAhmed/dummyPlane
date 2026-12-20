import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** The look of a tag, for an element that cannot be a `Tag` (a list's item). */
export const TAG = "rounded-sm border border-dp-line px-1.5 text-xs leading-5 text-dp-text-2";

/**
 * A word about a thing, beside its name ("Default", "Required", "General"): a hairline around it, 6px corners, quiet ink.
 * The one tag of the app; never a pill, whose round ends are a counter's alone (docs/design-system.md, Shape).
 */
export function Tag({ className, ...rest }: ComponentProps<"span">) {
  return <span {...rest} className={cn("inline-block shrink-0 whitespace-nowrap", TAG, className)} />;
}
