import { createContext, forwardRef, useContext, useId, type ComponentPropsWithoutRef, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { HOVERED_BOX, QUIET_BOX } from "@/canvas/ExtensionList";
import { PanelTabs, PanelTabsList, PanelTabsTrigger } from "@/components/PanelTabs";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";

/*
 * The parts a "form" section of the Settings page is written with (`sections.tsx`): its groups and its rows. A group
 * is a heading over a card, its rows parted by hairlines (the Settings audit of 2026-12-11, VIS-01 and VIS-02): the
 * heading is the strongest line of the group, and a rule leads the eye from a row's name to its control. A row reads
 * as the edit panel's switches do (`ExtensionList`): the name in the UI step, what it does under it, the control at
 * the right, and for an on/off setting the quiet box, the whole row its label.
 */

/** Whether a row stands in a group's card (`SettingsGroup`), which pads it and rules it; alone, it keeps its own edge. */
const InGroup = createContext(false);

/**
 * A group's heading: the UI step in the first ink at 600, a step over its rows' names (400) and two over their hints.
 * Not `.dp-label`, the quiet label of a panel's part, which must not be resized where it is used.
 */
export const GROUP_HEADING = "text-(length:--text-ui) leading-5 font-semibold text-dp-text";

/**
 * The groups of a form, side by side where the pane has room: columns of 24rem at least, as many as fit (one in a
 * 960 px window, two at 1,440, three at 1,920), each group whole in its column. The pane's width is used by the
 * groups, not left blank beside one long column (VIS-02).
 */
export const GROUP_COLUMNS = "columns-[24rem] gap-x-6 *:mb-6";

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
      {/* Not in a window too short to spare its line (600 px, the smallest): the name alone, the rows keep the room (PLAT-01). */}
      {description && <p className={cn("mt-1 max-w-2xl [@media(max-height:640px)]:hidden", SETTING_HINT)}>{description}</p>}
    </header>
  );
}

/**
 * The tabs of a section that holds more than one thing (the repo's presets and the templates they can start from),
 * first under the page's head: their names on the hairline, each with its count, and at the right what is the
 * section's own and always in reach (`aside`: the repo's defaults, the Fleet's agent), in one row, where a strip of
 * its own took 120 px from every screen. The panels are the caller's (`PanelTabsContent`, `SECTION_TAB_PANEL`).
 */
export function SectionTabs<T extends string>({
  value,
  onValueChange,
  tabs,
  aside,
  children,
}: {
  value: T;
  onValueChange: (next: T) => void;
  tabs: readonly { value: T; label: string; count?: number }[];
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <PanelTabs value={value} onValueChange={(next) => onValueChange(next as T)} className="min-h-0 flex-1">
      <div data-section-tabs className="flex shrink-0 flex-wrap items-end gap-x-6 border-b border-dp-line px-6">
        <PanelTabsList look="line" className="w-auto border-b-0">
          {tabs.map((tab) => (
            <PanelTabsTrigger key={tab.value} value={tab.value} data-section-tab={tab.value}>
              {tab.label}
              {tab.count !== undefined && (
                <span data-tab-count className="ml-1.5 font-mono text-xs text-dp-text-3 tabular-nums">
                  {tab.count}
                </span>
              )}
            </PanelTabsTrigger>
          ))}
        </PanelTabsList>
        {aside && <div className="ml-auto flex min-w-0 items-center py-1.5">{aside}</div>}
      </div>
      {children}
    </PanelTabs>
  );
}

/** A panel of `SectionTabs`: the whole of what is left under the tabs, laid out and scrolled by what it holds. */
export const SECTION_TAB_PANEL = "flex min-h-0 flex-1 flex-col";

/**
 * A choice in one line, its name before it: what stands at the right of a section's tabs. `control` gets the id it
 * must take (the name labels it) and the id of what it does, said to a screen reader (`hint`): the line has no room
 * to show it, and the name says enough to a person who sees it.
 */
export function InlinePick({
  label,
  hint,
  control,
  ...data
}: {
  label: string;
  hint?: string;
  control: (ids: { id: string; describedBy: string | undefined }) => ReactNode;
} & { [key: `data-${string}`]: string | undefined }) {
  const id = useId();
  const hintId = useId();
  return (
    <div {...data} className="flex min-w-0 items-center gap-2">
      <label htmlFor={id} className="shrink-0 text-(length:--text-ui) text-dp-text-2">
        {label}
      </label>
      {control({ id, describedBy: hint ? hintId : undefined })}
      {hint && (
        <span id={hintId} className="sr-only">
          {hint}
        </span>
      )}
    </div>
  );
}

/**
 * A pane with nothing in it yet, said so it can be acted on: a mark, what is missing in a few words, one line on what
 * it would be, and the ways to make the first one. Not the one-line `EmptyState`, which says a list is still being
 * read or that nothing is picked: this one stands where a person arrives with nothing made, and a 12 px line alone in
 * a 900 px pane told them nothing to do (the Settings audit of 2026-12-11, STATE-05; the user's "better empty states").
 */
export function EmptyPane({ icon: Icon, title, children, actions, ...data }: { icon: LucideIcon; title: string; children?: ReactNode; actions?: ReactNode } & { [key: `data-${string}`]: string | undefined }) {
  return (
    <div {...data} data-empty-pane className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
      <span aria-hidden className="grid size-10 place-items-center rounded-lg border border-dp-line text-dp-text-2 [&_svg]:size-5">
        <Icon />
      </span>
      <div className="flex max-w-sm flex-col gap-1">
        <p className="text-sm font-medium text-dp-text">{title}</p>
        {children && <p className={SETTING_HINT}>{children}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center justify-center gap-2">{actions}</div>}
    </div>
  );
}

/**
 * The grid of a gallery's cards (the templates of a section): as many columns of 17rem at least as the pane holds, the
 * cards of a row as tall as each other.
 */
export const CARD_GRID = "grid grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-3";

/** One card of a gallery: the group's own card (the same edge and radius), padded, its parts in a column. */
export const GALLERY_CARD = "flex flex-col gap-2 rounded-lg border border-dp-line p-3";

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

/**
 * A group of rows: its heading (`GROUP_HEADING`), which names the group for a screen reader too, over a card whose
 * rows are parted by hairlines. Unlabelled, the card alone sets the rows apart. Never broken across two columns.
 */
export function SettingsGroup({ label, children }: { label?: string; children: ReactNode }) {
  const id = useId();
  return (
    <section data-settings-group aria-labelledby={label ? id : undefined} className="flex break-inside-avoid flex-col gap-2">
      {label && (
        <h4 id={id} className={GROUP_HEADING}>
          {label}
        </h4>
      )}
      <InGroup.Provider value>
        <div className="flex flex-col divide-y divide-dp-line overflow-hidden rounded-lg border border-dp-line">{children}</div>
      </InGroup.Provider>
    </section>
  );
}

/**
 * What stands in a group's card and is no row: a line of text over a choice, a table. It takes the card's padding
 * once, for all it holds: a row inside it keeps its own edge.
 */
export function GroupBlock({ children, className }: { children: ReactNode; className?: string }) {
  const inGroup = useContext(InGroup);
  return (
    <div className={cn(inGroup && "px-3 py-2.5", className)}>
      <InGroup.Provider value={false}>{children}</InGroup.Provider>
    </div>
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
  const inGroup = useContext(InGroup);
  return (
    <div {...data} className={cn("group/row flex min-h-10 items-center gap-3 hover:bg-dp-hover", hint && "items-start", inGroup ? "px-3 py-2" : "-mx-2 rounded-md px-2 py-1.5")}>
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
        // Beside a hint, the box stands on the name's line, centred in its 20 px: a long hint left it half way down.
        className={cn(QUIET_BOX, HOVERED_BOX, hint && "mt-0.5")}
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
  stacked = false,
  ...data
}: {
  label: string;
  hint?: ReactNode;
  control: (ids: { id: string; describedBy: string | undefined }) => ReactNode;
  labels?: boolean;
  /** The control under the name, as wide as the row: a line of text to write, which a 224 px field at the right cut (FORM-01). */
  stacked?: boolean;
} & { [key: `data-${string}`]: string | undefined }) {
  const id = useId();
  const hintId = useId();
  const inGroup = useContext(InGroup);
  return (
    <div {...data} className={cn("flex min-h-10 gap-3", stacked ? "flex-col gap-1.5" : "items-center", inGroup ? "px-3 py-2" : "py-1.5")}>
      <div className="min-w-0 flex-1">
        <RowText label={label} hint={hint} hintId={hintId} htmlFor={labels ? id : undefined} />
      </div>
      <div className={stacked ? "min-w-0" : "shrink-0"}>{control({ id, describedBy: hint ? hintId : undefined })}</div>
    </div>
  );
}

/** Actions side by side, the app's outline buttons, wrapping when the column is narrow. */
export function ButtonRow({ children }: { children: ReactNode }) {
  const inGroup = useContext(InGroup);
  return <div className={cn("flex flex-wrap items-center gap-2", inGroup ? "px-3 py-2.5" : "py-1.5")}>{children}</div>;
}
