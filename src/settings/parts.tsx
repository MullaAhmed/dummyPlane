import { createContext, forwardRef, useContext, useEffect, useId, useRef, useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import { ChevronRight, type LucideIcon } from "lucide-react";
import { PANEL_SWITCH } from "@/canvas/SwitchRow";
import { PanelTabs, PanelTabsList, PanelTabsTrigger } from "@/components/PanelTabs";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { REVEAL } from "./reveal";

/*
 * The parts the Settings page's sections are written with (`sections.tsx`). Every page is read from top to bottom, on one
 * left edge (the user, 2026-12-25): a group's name stands in a label column at the left with its rows at the right, parted
 * by hairlines, and no box is drawn round it. Where the page is narrow the name folds above its rows. A row reads as the
 * edit panel's switches do: the name in the UI step, what it does under it, the control at the right.
 * The edge, the widths and the columns are set here and nowhere else (`pageLayout.test.ts` holds it).
 */

/** Whether a row stands in a group (`SettingsGroup`), whose hairlines part it from the next; alone, it is tighter. */
const InGroup = createContext(false);

/** The heading of a part inside a page: the UI step in the first ink at 600, over its rows' names and their hints. */
export const GROUP_HEADING = "text-(length:--text-ui) leading-5 font-semibold text-dp-text";

/** A group's name in the label column: a step over its rows' names, two under the page's title. */
const GROUP_NAME = "min-w-0 text-base leading-6 font-medium text-pretty text-dp-text";

/**
 * The page's left edge and where its content ends at the right: one edge for every section, the same under the head, the
 * tabs, the groups and the lists. What scrolls spans the pane, so its scrollbar stands at the pane's end.
 */
export const PAGE_EDGE = "px-6 @4xl/page:pl-12 @4xl/page:pr-[max(3rem,calc(100%-var(--settings-end,100%)))]";

/** How far a page's content reaches from the pane's left: a page of forms, and a page with a list beside a detail. */
export const PAGE_WIDTH = { form: "[--settings-end:64.5rem]", list: "[--settings-end:85.5rem]" } as const;

/** What scrolls under a head with no rule between them: once scrolled, its first lines fade out instead of being cut. */
const UNDER_HEAD = "scroll-fade-t [--scroll-fade-size:1.5rem] [--scroll-fade-reveal:1.5rem]";

/** A page of groups, one under the other, scrolling as a whole. `FORM_COLUMN` inside it is what the groups measure. */
// The scrollbar's 8 px are kept in the right margin whether it scrolls or not: the groups end where the head and the tabs do.
export const FORM_PAGE = cn("min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]", UNDER_HEAD, PAGE_EDGE, "pr-4 @4xl/page:pr-[calc(max(3rem,100%-var(--settings-end,100%))-0.5rem)]");
export const FORM_COLUMN = "@container/form flex min-w-0 flex-col gap-8 pt-(--page-top,0.5rem) pb-10";

/** What a person reads as sentences keeps a line's length. */
export const PROSE = "max-w-[62ch]";

/** A list and, beside it, what its chosen row shows. */
export const LIST_PAGE = cn("flex min-h-0 flex-1 gap-6 pt-(--page-top,0.5rem) @4xl/page:gap-12", PAGE_EDGE);

/** The page of the chosen row, beside the list: its head stays, `DETAIL_PAGE` scrolls under it, with room for focus rings. */
export const DETAIL = "@container/detail relative flex min-h-0 min-w-0 flex-1 flex-col";
export const DETAIL_HEAD = "flex min-h-8 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 pb-4";
export const DETAIL_TITLE = "min-w-0 truncate text-lg leading-6 font-medium text-dp-text";
// The gutter is kept whether it scrolls or not, in the page's right margin: the content ends on one line in every page.
export const DETAIL_PAGE = cn("-mr-4 -ml-2 min-h-0 flex-1 overflow-y-auto pr-2 pb-8 pl-2 [scrollbar-gutter:stable]", UNDER_HEAD);

/**
 * A part of a detail: its name in a column at the left, what it holds at the right, a hairline over both. Narrow, the
 * name stands over it. `heading`: its step, h4 where the detail has no heading of its own over it. `htmlFor`: the name
 * labels one field; `hint`: a line before the field.
 */
export function DetailPart({ label, heading: Heading = "h5", htmlFor, hint, children, ...data }: { label: ReactNode; heading?: "h4" | "h5"; htmlFor?: string; hint?: ReactNode; children: ReactNode } & { [key: `data-${string}`]: string | undefined }) {
  const id = useId();
  const name = "text-(length:--text-ui) leading-5 font-medium text-dp-text";
  return (
    <section {...data} aria-labelledby={id} className="grid gap-x-8 gap-y-2 border-t border-dp-line py-4.5 @2xl/detail:grid-cols-[9.5rem_minmax(0,1fr)]">
      {htmlFor ? (
        <label id={id} htmlFor={htmlFor} className={name}>
          {label}
        </label>
      ) : (
        <Heading id={id} className={name}>
          {label}
        </Heading>
      )}
      <div className="flex min-w-0 flex-col gap-2">
        {hint}
        {children}
      </div>
    </section>
  );
}

/** Where the page's head takes a section's own action ("New skill"): null until the head is drawn, undefined with no page. */
export const HeadActions = createContext<HTMLElement | null | undefined>(undefined);

/** A section's action, drawn at the right of the page's title; with no page round the section, where it is written. */
export function SectionActions({ children }: { children: ReactNode }) {
  const head = useContext(HeadActions);
  if (head === undefined) return <div className="flex justify-end">{children}</div>;
  return head && createPortal(children, head);
}

/** A section's name, over all it holds: the page's title, the step of Home's. */
export function SectionTitle({ children, className }: { children: ReactNode; className?: string }) {
  return <h3 className={cn("shrink-0 text-2xl font-medium tracking-tight text-dp-text", className)}>{children}</h3>;
}

/**
 * The head of every section, drawn by the page (`SettingsPage.tsx`), never by a section: its name, one line on what the
 * section holds, and at the right the section's own action (`SectionActions`), at one place whatever stands under it.
 */
export function SectionHeader({ title, description, actionsRef }: { title: string; description?: string; actionsRef?: (slot: HTMLElement | null) => void }) {
  return (
    <header data-section-header className={cn("flex shrink-0 items-start gap-6 pt-7 pb-4", PAGE_EDGE)}>
      <div className="min-w-0 flex-1">
        <SectionTitle>{title}</SectionTitle>
        {/* Not in a window too short to spare its line (600 px, the smallest): the name alone, the rows keep the room (PLAT-01). */}
        {description && <p className={cn("mt-0.5 [@media(max-height:640px)]:hidden", PROSE, SETTING_HINT)}>{description}</p>}
      </div>
      {actionsRef && <div ref={actionsRef} data-section-actions className="flex shrink-0 items-center gap-2 pt-1 empty:hidden" />}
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
      <div className={cn("shrink-0", PAGE_EDGE)}>
      <div data-section-tabs className="flex flex-wrap items-end gap-x-6 border-b border-dp-line">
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
      </div>
      {children}
    </PanelTabs>
  );
}

/** A panel of `SectionTabs`: the whole of what is left under the tabs, laid out and scrolled by what it holds. */
export const SECTION_TAB_PANEL = "flex min-h-0 flex-1 flex-col [--page-top:1.5rem]";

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

/** The label of a group of rows in a list down a section's side ("Rings", "Lists"): the section label, on the rows' edge. */
export const LIST_GROUP_LABEL = "dp-label px-2 pt-3 pb-1 first:pt-1";

/**
 * The list down a section's side, beside what its chosen row shows: 192 px in a narrow window, 264 px where the page is
 * wide. Its rows' text stands on the page's edge, their fill 8 px past it at both sides.
 */
export const SIDE_LIST = "-mx-2 flex w-48 shrink-0 flex-col @4xl/page:w-66";
/** What scrolls in the list. */
export const SIDE_ROWS = "min-h-0 flex-1 overflow-y-auto pb-6";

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
 * A group of rows: its name in the label column, which names the group for a screen reader too, and its rows at the
 * right between hairlines. Under the name, how it is meant or what acts on all of it (`aside`). Unlabelled, its rows
 * stand where the others do. Narrow, the name folds above them.
 */
export function SettingsGroup({ label, count, aside, children, ...data }: { label?: string; count?: ReactNode; aside?: ReactNode; children: ReactNode } & { [key: `data-${string}`]: string | undefined }) {
  const id = useId();
  return (
    <section
      data-settings-group
      {...data}
      aria-labelledby={label ? id : undefined}
      className="grid gap-y-2 @3xl/form:grid-cols-[14.5rem_minmax(0,1fr)] @3xl/form:gap-x-12 @2xl/detail:grid-cols-[9.5rem_minmax(0,1fr)] @2xl/detail:gap-x-8"
    >
      {label && (
        // Its line stands on the first row's name.
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 self-start @3xl/form:flex-col @3xl/form:items-start @3xl/form:pt-2.5 @2xl/detail:pt-2.5">
          <h4 id={id} className={GROUP_NAME}>
            {label}
            {count !== undefined && <span className="ml-2 font-mono text-xs font-normal text-dp-text-2 tabular-nums">{count}</span>}
          </h4>
          {aside}
        </div>
      )}
      <Rows className="@3xl/form:col-start-2 @2xl/detail:col-start-2">{children}</Rows>
    </section>
  );
}

/**
 * A group folded until asked for, laid out as `SettingsGroup`: its name is the button. What it holds stays drawn while
 * folded, so a link to a row in it (`openSettingsAt`) finds the row, and unfolds the group. `summary`: what it holds, in
 * its place while folded. `onUnfold`: for what is read only once asked for.
 */
export function FoldedGroup({ label, summary, onUnfold, children, ...data }: { label: string; summary?: string; onUnfold?: () => void; children: ReactNode } & { [key: `data-${string}`]: string | undefined }) {
  const [open, setOpen] = useState(false);
  const unfolded = useRef(onUnfold);
  unfolded.current = onUnfold;
  useEffect(() => {
    if (open) unfolded.current?.();
  }, [open]);
  const id = useId();
  const body = useId();
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const group = ref.current;
    // Open before the caller scrolls to the row.
    const show = () => flushSync(() => setOpen(true));
    group?.addEventListener(REVEAL, show);
    return () => group?.removeEventListener(REVEAL, show);
  }, []);
  return (
    <section
      ref={ref}
      data-settings-group
      {...data}
      aria-labelledby={id}
      className="grid gap-y-2 @3xl/form:grid-cols-[14.5rem_minmax(0,1fr)] @3xl/form:gap-x-12 @2xl/detail:grid-cols-[9.5rem_minmax(0,1fr)] @2xl/detail:gap-x-8"
    >
      <h4 id={id} className={cn("self-start @3xl/form:pt-2.5 @2xl/detail:pt-2.5", GROUP_NAME)}>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={body}
          onClick={() => setOpen((was) => !was)}
          className="-ml-1 flex items-center gap-1 rounded-sm pr-1 text-left focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:outline-none"
        >
          <ChevronRight aria-hidden className={cn("size-4 shrink-0 text-dp-text-2 transition-transform duration-(--dp-dur-fast) ease-(--dp-ease-out) motion-reduce:transition-none", open && "rotate-90")} />
          {label}
        </button>
      </h4>
      {summary && !open && <Rows className="@3xl/form:col-start-2 @2xl/detail:col-start-2"><p className={cn("py-3", SETTING_HINT)}>{summary}</p></Rows>}
      <div id={body} hidden={!open} className="min-w-0 @3xl/form:col-start-2 @2xl/detail:col-start-2">
        <Rows>{children}</Rows>
      </div>
    </section>
  );
}

/** Rows parted by hairlines, one over the first and one under the last: a group's, or alone at the head of a detail. */
export function Rows({ children, className, ...data }: { children: ReactNode; className?: string } & { [key: `data-${string}`]: string | undefined }) {
  return (
    <InGroup.Provider value>
      <div {...data} className={cn("flex min-w-0 flex-col divide-y divide-dp-line border-y border-dp-line", className)}>
        {children}
      </div>
    </InGroup.Provider>
  );
}

/**
 * What stands in a group and is no row: a line of text over a choice, a table. It takes a row's room once, for all it
 * holds: a row inside it is tighter.
 */
export function GroupBlock({ children, className }: { children: ReactNode; className?: string }) {
  const inGroup = useContext(InGroup);
  return (
    <div className={cn(inGroup && "py-3", className)}>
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
  const name = <span className={cn("block text-(length:--text-ui) leading-5 font-medium", greyed ? "text-dp-text-2" : "text-dp-text")}>{label}</span>;
  return (
    <>
      {htmlFor ? <label htmlFor={htmlFor}>{name}</label> : name}
      {hint && (
        <span id={hintId} className={cn("block", PROSE, SETTING_HINT)}>
          {hint}
        </span>
      )}
    </>
  );
}

/** The control's place at a row's end: level with the name and its first line, however long what follows is. */
const rowEnd = (hint: boolean) => cn("flex shrink-0 items-center self-start", hint ? "h-10" : "h-5");
const ROW = "min-h-11 gap-6";

/**
 * An on/off setting: the app's switch at the row's end, the whole row its label, so a press anywhere on it turns it. The
 * row's fill follows the pointer at once, 8 px past its text (docs/design-system.md, Motion). The switch shows `checked`
 * alone: a setting that asks first (Full auto) moves it once the answer is in.
 */
export function ToggleRow({
  label,
  hint,
  checked,
  onCheckedChange,
  disabled,
  pending,
  ...data
}: {
  label: string;
  hint?: ReactNode;
  checked: boolean;
  onCheckedChange: (on: boolean) => void;
  disabled?: boolean;
  /** This very switch is being turned: a mark beside it, and a screen reader hears it is busy. */
  pending?: ReactNode;
} & { [key: `data-${string}`]: string | undefined }) {
  const id = useId();
  const hintId = useId();
  const inGroup = useContext(InGroup);
  const room = inGroup ? "py-3" : "py-1.5";
  return (
    <div {...data} className={cn("group/row relative isolate flex before:absolute before:inset-y-0 before:-inset-x-2 before:-z-10 before:rounded-md", !disabled && "hover:before:bg-dp-hover")}>
      <label
        htmlFor={id}
        // A button in the hint (`MoreAbout`) keeps its press, by the pointer or a key: the label hands it to no switch.
        onClick={(event) => (event.target as Element).closest("button") && event.preventDefault()}
        className={cn("min-w-0 flex-1 pr-6", room, disabled ? "cursor-not-allowed" : "cursor-pointer")}
      >
        <RowText label={label} hint={hint} hintId={hintId} greyed={disabled} />
      </label>
      <span className={cn("box-content gap-3", room, rowEnd(Boolean(hint)))}>
        {pending}
        {/* Named by its name alone, as the edit panel's rows are: the label wraps the hint too, which is its description. */}
        <Switch
          id={id}
          aria-label={label}
          aria-describedby={hint ? hintId : undefined}
          aria-busy={pending ? true : undefined}
          checked={checked}
          disabled={disabled}
          onCheckedChange={onCheckedChange}
          className={cn(PANEL_SWITCH, !disabled && "data-unchecked:group-hover/row:border-dp-text-2")}
        />
      </span>
    </div>
  );
}

/**
 * A setting set by another control than a switch (a list to choose from, a button that asks): its name at the left, the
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
    <div {...data} className={cn("flex", ROW, stacked && "flex-col gap-2", inGroup ? "py-3" : "py-1.5")}>
      <div className="min-w-0 flex-1">
        <RowText label={label} hint={hint} hintId={hintId} htmlFor={labels ? id : undefined} />
      </div>
      <div className={stacked ? "min-w-0" : cn("min-h-5", hint ? "flex min-h-10 shrink-0 items-center self-start" : "-my-1 shrink-0")}>{control({ id, describedBy: hint ? hintId : undefined })}</div>
    </div>
  );
}

/** Actions side by side, the app's outline buttons, wrapping when the column is narrow. */
export function ButtonRow({ children }: { children: ReactNode }) {
  const inGroup = useContext(InGroup);
  return <div className={cn("flex flex-wrap items-center gap-2", inGroup ? "py-3" : "py-1.5")}>{children}</div>;
}
