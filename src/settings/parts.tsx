import { useId, type ReactNode } from "react";
import { HOVERED_BOX, QUIET_BOX } from "@/canvas/ExtensionList";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";

/*
 * The parts a "form" section of the Settings page is written with (`sections.tsx`): its groups and its rows. A row
 * reads as the edit panel's switches do (`ExtensionList`): the name in the UI step, what it does under it in
 * `text-xs`, the control at the right, and for an on/off setting the quiet box, the whole row its label.
 */

/**
 * A section's name, over its groups: what the list's row says, as a heading. It leads the section at the dialog
 * title's step (`text-base`), a step over the page's own header and two over the groups' labels.
 */
export function SectionTitle({ children, className }: { children: ReactNode; className?: string }) {
  return <h3 className={cn("shrink-0 text-base font-medium text-dp-text", className)}>{children}</h3>;
}

/** A group of rows under a label (`.dp-label`), which names the group for a screen reader too. Unlabelled, it only sets the rows apart. */
export function SettingsGroup({ label, children }: { label?: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={label ? id : undefined} className="flex flex-col gap-1">
      {label && (
        <h4 id={id} className="dp-label">
          {label}
        </h4>
      )}
      <div className="flex flex-col">{children}</div>
    </section>
  );
}

/**
 * What a setting does, under its name or over its group: the reading role (13 px) in the second ink, whole and wrapping, its lines
 * balanced so none ends on a lone word (`text-pretty`).
 */
export const SETTING_HINT = "text-(length:--text-ui) leading-5 text-pretty text-dp-text-2";

/** A row's name and, under it, what it does: whole, wrapping, never cut. */
function RowText({ label, hint, hintId, htmlFor, greyed }: { label: string; hint?: ReactNode; hintId: string; htmlFor?: string; greyed?: boolean }) {
  const name = <span className={cn("block text-(length:--text-ui) leading-5", greyed ? "text-dp-text-3" : "text-dp-text")}>{label}</span>;
  return (
    <>
      {htmlFor ? <label htmlFor={htmlFor}>{name}</label> : name}
      {hint && (
        <span id={hintId} className={cn("block", SETTING_HINT)}>
          {hint}
        </span>
      )}
    </>
  );
}

/**
 * An on/off setting: the row is the checkbox's label, so a press anywhere on it turns it. Its fill follows the
 * pointer at once, as every row the pointer sweeps (docs/design-system.md, Motion).
 */
export function ToggleRow({
  label,
  hint,
  checked,
  onCheckedChange,
  ...data
}: {
  label: string;
  hint?: ReactNode;
  checked: boolean;
  onCheckedChange: (on: boolean) => void;
} & { [key: `data-${string}`]: string | undefined }) {
  const id = useId();
  const hintId = useId();
  return (
    <div {...data} className="group/row -mx-2 flex min-h-10 items-center gap-3 rounded-md px-2 py-1.5 hover:bg-dp-hover">
      <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer">
        <RowText label={label} hint={hint} hintId={hintId} />
      </label>
      {/* Named by its name alone, as the edit panel's rows are: the label wraps the hint too, which is its description. */}
      <Checkbox
        id={id}
        aria-label={label}
        aria-describedby={hint ? hintId : undefined}
        checked={checked}
        onCheckedChange={(next) => onCheckedChange(next === true)}
        className={cn(QUIET_BOX, HOVERED_BOX)}
      />
    </div>
  );
}

/**
 * A setting set by another control than a box (a list to choose from, a button that asks): its name at the left, the
 * control at the right. `control` gets the id it must take (the name labels it) and the hint's id, for its
 * `aria-describedby`. A button names itself (`labels={false}`): a label would take its name's place.
 */
export function SettingRow({
  label,
  hint,
  control,
  labels = true,
  ...data
}: {
  label: string;
  hint?: ReactNode;
  control: (ids: { id: string; describedBy: string | undefined }) => ReactNode;
  labels?: boolean;
} & { [key: `data-${string}`]: string | undefined }) {
  const id = useId();
  const hintId = useId();
  return (
    <div {...data} className="flex min-h-10 items-center gap-3 py-1.5">
      <div className="min-w-0 flex-1">
        <RowText label={label} hint={hint} hintId={hintId} htmlFor={labels ? id : undefined} />
      </div>
      <div className="shrink-0">{control({ id, describedBy: hint ? hintId : undefined })}</div>
    </div>
  );
}

/** Actions side by side, the app's outline buttons, wrapping when the column is narrow. */
export function ButtonRow({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2 py-1.5">{children}</div>;
}
