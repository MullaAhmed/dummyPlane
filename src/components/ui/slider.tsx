import * as React from "react"
import { cn } from "@/lib/utils"
import { Slider as SliderPrimitive } from "radix-ui"

/** Half the thumb's width: Radix keeps the thumb inside the track, so a stop sits this far in from each end. */
const THUMB_HALF = 6

/** Where the thumb's centre stands at `percent` of the way along: the track's own percent, moved in by the thumb's half. */
const stopLeft = (percent: number) => `calc(${percent}% + ${THUMB_HALF - (percent * THUMB_HALF) / 50}px)`

/**
 * A horizontal slider of one thumb, on the panel's scale: a 4 px track in the
 * line colour, the part up to the thumb in ink, a 12 px thumb. Its stops are
 * its `step`s; the thumb follows the pointer at once (no slide animation),
 * only its colours fade. The thumb is the control a screen reader meets:
 * `thumbLabel` names it, `valueText` says its value in words. `notched` cuts
 * the track at each stop between its ends, so a few levels read as levels;
 * `thumbClassName` restyles the thumb (a value shown but not chosen).
 */
function Slider({
  className,
  thumbLabel,
  valueText,
  notched = false,
  thumbClassName,
  ...props
}: React.ComponentProps<typeof SliderPrimitive.Root> & { thumbLabel?: string; valueText?: string; notched?: boolean; thumbClassName?: string }) {
  const { min = 0, max = 100, step = 1 } = props
  const stops = notched && step > 0 ? Math.round((max - min) / step) : 0
  return (
    <SliderPrimitive.Root
      data-slot="slider"
      className={cn(
        "relative flex w-full touch-none items-center select-none data-disabled:cursor-not-allowed data-disabled:opacity-50",
        className
      )}
      {...props}
    >
      <SliderPrimitive.Track data-slot="slider-track" className="relative h-1 grow overflow-hidden rounded-sm bg-dp-line">
        <SliderPrimitive.Range data-slot="slider-range" className="absolute h-full bg-dp-text-3" />
        {/* The stops between the ends: a 2 px cut in the surface's colour, over the line and the ink alike. */}
        {Array.from({ length: Math.max(0, stops - 1) }, (_, index) => (
          <span key={index} data-slot="slider-notch" aria-hidden className="absolute top-0 h-full w-0.5 -translate-x-1/2 bg-dp-surface" style={{ left: stopLeft(((index + 1) / stops) * 100) }} />
        ))}
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb
        data-slot="slider-thumb"
        aria-label={thumbLabel}
        aria-valuetext={valueText}
        className={cn(
          "block size-3 shrink-0 rounded-full border border-dp-text-2 bg-dp-surface transition-colors duration-(--dp-dur-fast) ease-(--dp-ease-out) outline-none after:absolute after:-inset-2 hover:border-dp-text focus-visible:ring-2 focus-visible:ring-dp-accent/70",
          thumbClassName
        )}
      />
    </SliderPrimitive.Root>
  )
}

export { Slider }
