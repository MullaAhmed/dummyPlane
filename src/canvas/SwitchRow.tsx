import { useId, type ReactNode } from "react";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { keepCanvasFocus } from "./PanelAction";

/**
 * The panel's switches, off: an outlined track (the control's 3:1 boundary) and a smaller knob in the muted ink, where
 * the shared switch fills the track with that boundary's ink, which calm reads as nearly on. On, the
 * shared look: the track in the accent, the knob full size. The knob's size eases with its slide (a scale). Its hit area
 * reaches 8 px past it at each side, the room its row and its list keep (the shared 12 would overflow them sideways).
 */
export const PANEL_SWITCH =
  "after:-inset-x-2 data-unchecked:border-dp-line-strong data-unchecked:bg-transparent data-unchecked:[&_[data-slot=switch-thumb]]:scale-75 data-unchecked:[&_[data-slot=switch-thumb]]:bg-dp-text-3";

/**
 * The edit panel's on/off row: its name at the UI step, its switch at the right, and under both, the panel's whole
 * width, a quiet line when there is something to know. The row answers the pointer (its fill, 8 px past the panel's
 * text, like Settings' rows); a press on its name or its line turns it, as on the switch.
 */
export const SWITCH_ROW = "group/row -mx-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 rounded-md px-2 py-1 hover:bg-dp-hover";

export function SwitchRow({
  label,
  note,
  noteClassName,
  checked,
  onCheckedChange,
  disabled,
  ...data
}: {
  label: string;
  /** Under the name, the panel's whole width: what it means, or where it stands. */
  note?: ReactNode;
  noteClassName?: string;
  checked: boolean;
  onCheckedChange: (on: boolean) => void;
  /** Greyed by its ink, the note saying why: it turns nothing. */
  disabled?: boolean;
} & { [key: `data-${string}`]: string | undefined }) {
  const id = useId();
  const noteId = `${id}-note`;
  return (
    <div className={SWITCH_ROW}>
      <label htmlFor={id} onMouseDown={keepCanvasFocus} className={cn("min-w-0 truncate text-(length:--text-ui) leading-5", disabled ? "text-dp-text-3" : "cursor-pointer text-dp-text")}>
        {label}
      </label>
      {/* Named by its name alone: its line describes it. A press keeps the keyboard on the canvas, as every control of the panel. */}
      <Switch
        id={id}
        aria-label={label}
        aria-describedby={note ? noteId : undefined}
        checked={checked}
        onCheckedChange={onCheckedChange}
        disabled={disabled}
        onMouseDown={keepCanvasFocus}
        className={PANEL_SWITCH}
        {...data}
      />
      {note && (
        <label id={noteId} htmlFor={id} onMouseDown={keepCanvasFocus} className={cn("col-span-2 text-xs leading-4 text-dp-text-3", !disabled && "cursor-pointer", noteClassName)}>
          {note}
        </label>
      )}
    </div>
  );
}
