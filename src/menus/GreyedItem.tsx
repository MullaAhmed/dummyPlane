import type { ComponentProps } from "react";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { GreyedHint } from "@/shell/GreyedHint";

/**
 * A menu row that may not act now, and says why: greyed by its ink (never by opacity, which a row that explains itself
 * must not take: the design system's Disabled), the reason in the app's hint beside it. `why` set is the row greyed;
 * without it the row is as any other. For the rows no command of the registry draws (`CommandItem` does it for those).
 */
export function GreyedItem({ why, className, ...props }: ComponentProps<typeof DropdownMenuItem> & { why?: string | null }) {
  const reason = why || null;
  return (
    <GreyedHint label={reason} side="right">
      <DropdownMenuItem {...props} disabled={reason !== null || props.disabled} className={cn(reason !== null && "text-dp-text-3 data-disabled:opacity-100", className)} />
    </GreyedHint>
  );
}
