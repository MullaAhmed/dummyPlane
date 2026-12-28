import { useState } from "react";
import { Slider } from "@/components/ui/slider";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import type { EffortLevel } from "@/mission/router";
import { canvasMessages } from "./messages";

/**
 * The effort slider's track, drawn here rather than in the shared slider: a 2 px line in the field's hairline, the part
 * up to the thumb in the second ink, and each stop a short tick across the line, where the shared slider cuts its 4 px
 * track into blocks that read as broken.
 */
const EFFORT_TRACK = cn(
  "[&_[data-slot=slider-track]]:h-0.5 [&_[data-slot=slider-track]]:overflow-visible [&_[data-slot=slider-track]]:bg-dp-line-strong",
  "[&_[data-slot=slider-range]]:bg-dp-text-2",
  "[&_[data-slot=slider-notch]]:-top-0.5 [&_[data-slot=slider-notch]]:h-1.5 [&_[data-slot=slider-notch]]:w-px [&_[data-slot=slider-notch]]:bg-dp-text-3",
);

/**
 * The effort, on a slider of `levels`, lightest first, after a first stop that names none (Auto: no flag, the level
 * is the CLI's). The thumb rests on the level chosen here, filled; with none chosen, on the level in force (`own`),
 * hollow, and on Auto only when that level cannot be told. Dropped on Auto, a chosen level is handed back: the thumb
 * goes to the level in force. `settled` (a chat, which always has a level of its own): no first stop. It follows a drag at once; the level is stored when the drag or the key ends, once.
 */
export function EffortSlider({ levels, value, own, fromPreset = false, settled = false, onChange }: { levels: readonly EffortLevel[]; value: EffortLevel | undefined; own?: EffortLevel; fromPreset?: boolean; settled?: boolean; onChange: (effort: EffortLevel | undefined) => void }) {
  const t = useMessages(canvasMessages).selection;
  const stopOf = (level: EffortLevel | undefined) => (level ? levels.indexOf(level) + 1 : 0);
  const rest = stopOf(value) || stopOf(own);
  // Where a drag has the thumb, until it ends. Radix says nothing at the end of a drag that comes back to the stop it
  // left, so the pointer's release ends it too, and so does any change of where the thumb rests (an undo, another
  // model, a new report): the thumb never stays where a drag left it.
  const [moving, setMoving] = useState<number | null>(null);
  const [seen, setSeen] = useState(rest);
  if (seen !== rest) {
    setSeen(rest);
    setMoving(null);
  }
  const endDrag = () => queueMicrotask(() => setMoving(null));
  const shown = moving ?? rest;
  const levelAt = (stop: number): EffortLevel | undefined => (stop > 0 ? levels[stop - 1] : undefined);
  const nameAt = (stop: number) => {
    const level = levelAt(stop);
    // The first stop gives no level of its own: the preset's, when it names one.
    return level ? t.efforts[level] : fromPreset ? t.effortPreset : t.effortAuto;
  };
  return (
    <div className="flex h-7 min-w-0 items-center gap-3">
      <Slider
        min={settled ? 1 : 0}
        max={levels.length}
        step={1}
        notched
        value={[shown]}
        thumbLabel={t.effort}
        valueText={nameAt(shown)}
        data-effort-set={value ? "here" : "own"}
        thumbClassName={cn("size-3.5", value && "border-dp-text bg-dp-text")}
        onValueChange={([stop]) => setMoving(stop)}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onValueCommit={([stop]) => {
          // Radix reports a key's step after committing it: the drag is over once both have been heard.
          endDrag();
          const next = levelAt(stop);
          if (next !== value) onChange(next);
        }}
        className={cn("min-w-0 flex-1", EFFORT_TRACK)}
      />
      {/* A slot as wide as the longest level ("Extra high"), so the track never moves as the name changes. */}
      <span data-effort aria-hidden className="w-18 shrink-0 truncate text-(length:--text-ui) text-dp-text">
        {nameAt(shown)}
      </span>
    </div>
  );
}
