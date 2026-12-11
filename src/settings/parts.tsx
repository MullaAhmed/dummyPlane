import { forwardRef, useId, type ComponentPropsWithoutRef, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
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

/**
 * The head of every section, drawn by the page (`SettingsPage.tsx`), never by a section: its name and, under it, one
 * line on what the section holds, at one place and one padding whatever the section lays out under it (the Settings
 * audit of 2026-12-11, DS-01). It stays while the section's content scrolls, a hairline under it.
 */
export function SectionHeader({ title, description }: { title: string; description?: string }) {
  return (
    <header data-section-header className="shrink-0 border-b border-dp-line px-6 pt-5 pb-4">
      <SectionTitle>{title}</SectionTitle>
      {description && <p className={cn("mt-1 max-w-2xl", SETTING_HINT)}>{description}</p>}
    </header>
  );
}

/** The label of a group of rows in a list down a section's side ("Rings", "Lists"): the section label, on the rows' edge. */
export const LIST_GROUP_LABEL = "dp-label px-2 pt-3 pb-1 first:pt-1";

/**
 * The list down a section's side, beside what its chosen row shows: 176 px on a narrow section (a 960 px window), 256 px
 * where the section is wide (its parent is the size container), a hairline at its right.
 */
export const SIDE_LIST = "flex w-44 shrink-0 flex-col border-r border-dp-line @3xl:w-64";

/**
 * A row of a list down a section's side: the section list, the agent presets, the fleet types, the menus. One row for
 * all four (the Settings audit of 2026-12-11, DS-01), so "chosen" looks the same wherever a list stands: the UI step,
 * the selection's tint (`bg-dp-accent-soft`, `dp-on-soft`), the fill snapping under the pointer and the arrows
 * (docs/design-system.md, Motion). A name alone is a 32 px row in the second ink, the menu's row; with a `summary` under
 * it the name takes the first ink and the summary the third. `nameAside` stands beside the name (a "Built in" tag, a
 * "Changed" one), `summaryAside` after the summary (a preset's marks). The caller says what the row is to a screen
 * reader: a tab (Radix, `asChild`), or `aria-current` on a plain list's row.
 */
export const ListRow = forwardRef<
  HTMLButtonElement,
  Omit<ComponentPropsWithoutRef<"button">, "children" | "name"> & {
    chosen: boolean;
    name: string;
    icon?: LucideIcon;
    nameAside?: ReactNode;
    summary?: string;
    summaryAside?: ReactNode;
  }
>(function ListRow({ chosen, name, icon: Icon, nameAside, summary, summaryAside, className, ...props }, ref) {
  const twoLines = summary !== undefined;
  return (
    <button
      ref={ref}
      type="button"
      {...props}
      data-chosen={chosen || undefined}
      className={cn(
        "flex w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-(length:--text-ui) outline-none hover:bg-dp-hover focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:ring-inset [&_svg]:size-4 [&_svg]:shrink-0",
        twoLines ? "py-1.5" : "h-8 text-dp-text-2 hover:text-dp-text",
        chosen && "bg-dp-accent-soft text-dp-text dp-on-soft hover:bg-dp-accent-soft",
        className,
      )}
    >
      {Icon && <Icon aria-hidden />}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          {/* Cut to its width at the edge; a two-line row gives its whole name in a native title (docs/design-system.md, Interaction: Hints). */}
          <span data-row-name title={twoLines ? name : undefined} className={cn("min-w-0 flex-1 truncate leading-5", twoLines && "text-dp-text")}>
            {name}
          </span>
          {nameAside}
        </span>
        {twoLines && (
          <span className="flex items-center gap-1.5 text-xs text-dp-text-3">
            <span data-row-summary title={summary} className="min-w-0 truncate">
              {summary}
            </span>
            {summaryAside}
          </span>
        )}
      </span>
    </button>
  );
});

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
