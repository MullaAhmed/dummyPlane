import * as React from "react"
import { cn } from "@/lib/utils"

/** Wears the same skin as Input (its 3:1 control boundary, text size, placeholder, focus, invalid, disabled); only its height differs. */
function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "flex field-sizing-content min-h-16 w-full rounded-md border border-dp-field-edge bg-dp-field px-2.5 py-2 text-(length:--text-ui) text-dp-text transition-[color,background-color,border-color] duration-(--dp-dur-fast) ease-(--dp-ease-out) outline-none hover:border-dp-field-edge-hover hover:bg-dp-hover placeholder:text-dp-text-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-dp-field-edge disabled:hover:bg-dp-field aria-invalid:border-dp-danger aria-invalid:ring-2 aria-invalid:ring-dp-danger",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
