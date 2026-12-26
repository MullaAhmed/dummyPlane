import { useId, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { ChevronRight, Search, type LucideIcon } from "lucide-react";
import { PanelToggleItem } from "@/components/PanelTabs";
import { SideColumn } from "@/components/SideColumn";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToggleGroup } from "@/components/ui/toggle-group";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { LIST_GROUP_LABEL } from "@/settings/parts";
import { libraryPageMessages } from "./messages";

/*
 * The one layout of the Library's lists (docs/design-system.md, Library): presets, fleet types, skills, plugins and what is
 * shared. A list at the left (search, filter, groups of two-line rows, `ListRow`), what its chosen row holds at the right:
 * one head (`KitHead`), then parts between hairlines (`DetailPart`). A section brings its rows and its parts, never a
 * frame of its own.
 */

/** The page under the head row: the list and the detail, parted by a hairline. */
export const KIT_PAGE = "flex min-h-0 flex-1";

/** The detail: what stands over the page (a panel at its side) is placed in it. */
export const KIT_DETAIL = "@container/detail relative flex min-h-0 min-w-0 flex-1 flex-col";
const EDGE = "px-6 @3xl/detail:px-8";
/** How far a detail reaches: the same in every list. */
const COLUMN = "w-full max-w-[60rem]";
/** What of a detail scrolls, and the column in it. */
export const KIT_SCROLL = cn("min-h-0 flex-1 overflow-y-auto pt-6 pb-10 [scrollbar-gutter:stable]", EDGE);
export const KIT_COLUMN = cn("flex flex-col", COLUMN);
/** A line that stays at a detail's foot, under what scrolls. */
export const KIT_FOOT = cn("shrink-0 border-t border-dp-line py-2.5", EDGE);

/** The search and the filter of a list, kept while the section is open. */
export interface KitSearch<S extends string> {
  query: string;
  setQuery: (next: string) => void;
  scope: S;
  setScope: (next: S) => void;
  /** Whether one of `texts` holds what is typed; everything does while nothing is. */
  matches: (...texts: (string | undefined)[]) => boolean;
  /** Shows everything again: something was just made, and must be seen. */
  reset: () => void;
}

export function useKitSearch<S extends string>(first: S): KitSearch<S> {
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<S>(first);
  const needle = query.trim().toLowerCase();
  const matches = useMemo(() => (...texts: (string | undefined)[]) => !needle || texts.some((text) => text?.toLowerCase().includes(needle)), [needle]);
  const reset = () => {
    setQuery("");
    setScope(first);
  };
  return { query, setQuery, scope, setScope, matches, reset };
}

/** Up and Down walk the rows, from the search too; Home and End go to the ends. */
function walk(event: KeyboardEvent<HTMLElement>) {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
  const from = event.target as HTMLElement;
  const typing = from instanceof HTMLInputElement;
  if (from.closest("[role=radiogroup], [role=group][data-slot=toggle-group]") || (typing && event.key !== "ArrowDown")) return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-kit-rows] button:has([data-row-name])")];
  const at = rows.indexOf(from.closest("button") as HTMLElement);
  const next = event.key === "Home" ? rows[0] : event.key === "End" ? rows.at(-1) : rows[Math.max(0, Math.min(rows.length - 1, at + (event.key === "ArrowUp" ? -1 : 1)))];
  if (!next) return;
  event.preventDefault();
  next.focus();
}

/**
 * A list's side: its search, its filter, what a section adds under them (`tools`), its groups, and at its foot what acts
 * on the whole list. `nothing`: no row is left by the search or the filter, which is then said here, with the way back.
 */
export function KitSide<S extends string>({
  label,
  searchLabel,
  search,
  scopes,
  tools,
  nothing,
  foot,
  children,
}: {
  label: string;
  searchLabel: string;
  search: KitSearch<S>;
  scopes?: readonly { value: S; label: string }[];
  tools?: ReactNode;
  nothing?: boolean;
  foot?: ReactNode;
  children: ReactNode;
}) {
  const t = useMessages(libraryPageMessages);
  return (
    <SideColumn splitKey="library-side" label={t.sideWidth} data-kit-side onKeyDown={walk}>
      <div className="flex shrink-0 flex-col gap-2 px-3 pt-3 pb-2">
        <div className="relative">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-dp-text-3" />
          <Input
            type="search"
            data-kit-search
            aria-label={searchLabel}
            placeholder={searchLabel}
            value={search.query}
            spellCheck={false}
            onChange={(e) => search.setQuery(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key !== "Escape" || search.query === "") return;
              e.preventDefault();
              search.setQuery("");
            }}
            className="h-7 pl-8"
          />
        </div>
        {scopes && (
          <ToggleGroup type="single" aria-label={t.filter} value={search.scope} onValueChange={(next) => next && search.setScope(next as S)} spacing={1} className="w-full">
            {scopes.map((scope) => (
              <PanelToggleItem key={scope.value} value={scope.value} data-kit-scope={scope.value} className="min-w-0 flex-auto px-1.5">
                {scope.label}
              </PanelToggleItem>
            ))}
          </ToggleGroup>
        )}
        {tools}
      </div>
      <nav aria-label={label} data-kit-rows className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        {children}
        {nothing && (
          <div data-kit-nothing className="flex flex-col items-start gap-2 px-2 py-3">
            <p className="max-w-full text-(length:--text-ui) leading-5 break-words text-dp-text-2">{search.query.trim() ? t.noMatch(search.query.trim()) : t.noneYet}</p>
            {search.query.trim() && (
              <Button type="button" variant="outline" size="sm" onClick={() => search.setQuery("")}>
                {t.clearSearch}
              </Button>
            )}
          </div>
        )}
      </nav>
      {foot && <div className="shrink-0 border-t border-dp-line p-2">{foot}</div>}
    </SideColumn>
  );
}

/** A group of a list's rows, under its name and how many it holds; nothing while it is empty, unless `none` says so. */
export function KitGroup<T>({ id, label, items, row, none }: { id: string; label: string; items: readonly T[]; row: (item: T) => ReactNode; none?: string }) {
  if (items.length === 0 && !none) return null;
  return (
    <section data-kit-group={id} aria-label={label} className="not-first:pt-2">
      <h4 className={LIST_GROUP_LABEL}>
        {label}
        {items.length > 0 && <span className="ml-1.5 font-mono font-normal text-dp-text-3 tabular-nums">{items.length}</span>}
      </h4>
      {items.length === 0 ? <p className="px-2 pb-1 text-xs text-dp-text-3">{none}</p> : <ul className="flex flex-col gap-0.5">{items.map(row)}</ul>}
    </section>
  );
}

/** The name in a detail's head, where it is written in place: the head's own size, its frame quiet until pointed at. */
export const KIT_NAME_FIELD = "-mx-2 h-8 w-auto max-w-[calc(100%+1rem)] min-w-16 field-sizing-content border-transparent bg-transparent px-2 text-lg font-semibold md:text-lg focus-visible:border-dp-field-edge";
/** The line under it, the same way. */
export const KIT_LINE_FIELD = "-mx-2 h-7 w-[calc(100%+1rem)] border-transparent bg-transparent px-2 text-ellipsis text-dp-text-2 focus-visible:border-dp-field-edge focus-visible:text-dp-text";

/**
 * The head of every detail: what kind of thing it is (its mark), its name, words about it (`tags`), one line on what it is
 * for, and at the right what can be done, the quiet ones first. `name` and `line` are fields where they are edited in place.
 */
export function KitHead({ icon: Icon, name, tags, line, actions }: { icon: LucideIcon; name: ReactNode; tags?: ReactNode; line?: ReactNode; actions?: ReactNode }) {
  return (
    <header data-kit-head className="flex items-start gap-3 pb-6">
      <span aria-hidden className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-lg border border-dp-line text-dp-text-2 [&_svg]:size-4.5">
        <Icon />
      </span>
      <div className="flex min-w-0 flex-1 flex-wrap items-start gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-60 flex-col">
          <div className="flex min-h-8 min-w-0 flex-wrap items-center gap-x-2">
            {typeof name === "string" ? (
              <h3 title={name} data-kit-name className="min-w-0 truncate text-lg leading-6 font-semibold text-dp-text">
                {name}
              </h3>
            ) : (
              name
            )}
            {tags}
          </div>
          {typeof line === "string" ? <p className="max-w-[72ch] text-(length:--text-ui) leading-5 text-pretty break-words text-dp-text-2">{line}</p> : line}
        </div>
        {actions && <div className="flex min-h-8 shrink-0 flex-wrap items-center gap-1.5">{actions}</div>}
      </div>
    </header>
  );
}

/** "Advanced": what a page holds that most never need, folded at its foot. */
export function KitFold({ label, open: first = false, children, ...data }: { label: string; open?: boolean; children: ReactNode } & { [key: `data-${string}`]: string | undefined }) {
  const [open, setOpen] = useState(first);
  const id = useId();
  return (
    <div {...data} className="border-t border-dp-line py-3">
      <button
        type="button"
        data-kit-fold
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
        className="-ml-1 flex items-center gap-1 rounded-sm px-1 py-1 text-(length:--text-ui) leading-5 text-dp-text-2 hover:text-dp-text focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:outline-none"
      >
        <ChevronRight aria-hidden className={cn("size-3.5 shrink-0 transition-transform duration-(--dp-dur-fast) ease-(--dp-ease-out) motion-reduce:transition-none", open && "rotate-90")} />
        {label}
      </button>
      {open && (
        <div id={id} className="pt-3 @2xl/detail:pl-[11.5rem]">
          {children}
        </div>
      )}
    </div>
  );
}
