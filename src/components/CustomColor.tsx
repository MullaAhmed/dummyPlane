import { Pipette } from "lucide-react";
import { Hint } from "@/shell/buttons";
import { cn } from "@/lib/utils";
import { markOn } from "@/theme/colorMath";

/**
 * Any other colour, at the end of a row of swatches: the browser's own colour input behind a round of their size (there
 * is no shadcn colour picker). `onPick` hears every colour the picker passes through, as it is dragged. `chosen` says the
 * colour in force came from here: the round wears it, ringed as a chosen swatch is. `value` is where the picker opens.
 */
export function CustomColor({ label, value, chosen = false, onPick }: { label: string; value?: string; chosen?: boolean; onPick: (color: string) => void }) {
  return (
    <Hint label={label}>
      <label
        data-custom-color={chosen ? "chosen" : ""}
        style={chosen && value ? { backgroundColor: value, color: markOn(value) } : undefined}
        className={cn(
          "relative grid size-6 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-full border border-dp-line text-dp-text-2 transition-[color,background-color,scale] duration-(--dp-dur-fast) ease-(--dp-ease-out) hover:bg-dp-hover hover:text-dp-text active:scale-[0.97] motion-reduce:active:scale-100 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-dp-accent/70 motion-reduce:transition-[color,background-color]",
          chosen && "ring-2 ring-dp-accent ring-offset-2 ring-offset-dp-surface",
        )}
      >
        <Pipette aria-hidden className="size-3.5" />
        <input
          type="color"
          aria-label={label}
          {...(value ? { value: value.toLowerCase() } : {})}
          className="absolute inset-0 cursor-pointer opacity-0"
          onChange={(event) => onPick(event.target.value)}
        />
      </label>
    </Hint>
  );
}
