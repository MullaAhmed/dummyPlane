import { useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { SETTING_HINT } from "./parts";

/**
 * A setting's hint whose whole truth is long: the line that must be read, and a button that opens the rest beside it.
 * It goes in a row's `hint`: a press on the button is the button's alone, never the row's switch.
 */
export function MoreAbout({ line, more, paragraphs }: { line: string; more: string; paragraphs: readonly string[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <span className="block">{line}</span>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            data-more-about=""
            // The row is the switch's label: this press is not for the switch.
            onClick={(event) => {
              event.preventDefault();
              setOpen(!open);
            }}
            className="mt-0.5 rounded-sm text-dp-text underline decoration-dp-line-strong underline-offset-4 outline-none hover:decoration-current focus-visible:ring-2 focus-visible:ring-dp-accent/70"
          >
            {more}
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" aria-label={more} data-more-about-text="" className="w-[min(34rem,calc(100vw-2rem))]">
          <div className={cn("flex flex-col gap-2 text-left", SETTING_HINT)}>
            {paragraphs.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
          </div>
        </PopoverContent>
      </Popover>
    </>
  );
}
