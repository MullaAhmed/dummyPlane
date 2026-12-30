import { useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { Archive, ChevronLeft, ChevronRight, Ellipsis, FolderGit2, Layers, MessageSquarePlus, Plus, Search } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import type { MenuId } from "@/engine/manage/menu";
import { keepListed, noSelection, rangeTo, toggle, type Selection } from "@/engine/manage/select";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { IconButton } from "@/shell/buttons";
import { ChatListDialog } from "./ChatListDialogs";
import { ChatMenuItems, SnoozeItems, type Asking, type MenuActions } from "./ChatListMenu";
import { ChatListRow, ListShown, type RowProps } from "./ChatListRow";
import type { ListedRow, ListedSection } from "./listView";
import { chatListMessages } from "./messages";
import type { ChatListActions, ChatListShown } from "./shown";

interface ListProps {
  shown: ChatListShown;
  actions: ChatListActions;
  /** What the list's head begins with: the button that puts it away (`../ChatWorkspace.tsx`). */
  head?: ReactNode;
  /** What its foot ends with, beside the archive: the ways to what the list does not hold (`../client`). */
  foot?: ReactNode;
}

/**
 * Every chat of the project, whatever canvas its card is on, or with no card left: what needs the person apart, the
 * rest by what was decided of it (pinned, active, snoozed, settled). Ctrl and Shift with a click pick several, which the
 * bar at the foot then changes together. Everything the list says and does comes in `shown` and `actions`.
 */
export function ChatList(props: ListProps) {
  return (
    <ListShown value={props.shown}>
      <List {...props} />
    </ListShown>
  );
}

function List({ shown, actions, head, foot }: ListProps) {
  const t = useMessages(chatListMessages);
  const { list, openId, found, archive } = shown;
  const [asking, setAsking] = useState<Asking | null>(null);
  const [chosen, setChosen] = useState<Selection>(noSelection);
  const body = useRef<HTMLDivElement>(null);

  // The chats on screen, in the order they are drawn: what a range and the arrow keys walk.
  const order = useMemo(
    () => (archive ? archive.rows.map(({ chat }) => chat.id) : found ? [...found.chats, ...found.messages].map(({ row }) => row.chat.id) : list.order),
    [archive, found, list.order],
  );
  // A chat that left the list is no longer picked: nothing unseen is changed.
  const picked = keepListed(chosen, order);
  const picking = picked.ids.size > 0;
  const menu = useMemo(
    (): MenuActions => ({
      change: (ids, change) => {
        actions.change(ids, change);
        setChosen(noSelection);
      },
      ask: setAsking,
    }),
    [actions],
  );

  // What a press goes by, as it stands when it comes: the rows are handed the same functions all along, and are not drawn
  // again for a list that was read anew.
  const at = useRef({ picked, order, openId, actions });
  at.current = { picked, order, openId, actions };
  const { press, pick } = useMemo(
    () => ({
      press: (id: string, event: MouseEvent) => {
        const { picked, order, openId, actions } = at.current;
        if (event.shiftKey) setChosen(rangeTo(picked, id, order, openId));
        else if (event.ctrlKey || event.metaKey) setChosen(toggle(picked, id, openId));
        else {
          setChosen(noSelection);
          actions.open(id);
        }
      },
      pick: (id: string) => setChosen(toggle(at.current.picked, id)),
    }),
    [],
  );
  const row = (one: ListedRow, more: Pick<RowProps, "namesGroup" | "ranges" | "snippet"> = {}) => (
    <ChatListRow
      key={one.chat.id}
      row={one}
      now={shown.now}
      pull={shown.pulls?.[one.chat.id]}
      open={one.chat.id === openId}
      picking={picking}
      picked={picked.ids.has(one.chat.id)}
      press={press}
      pick={pick}
      {...more}
      {...menu}
    />
  );

  // Up and Down go from chat to chat, as in any list; Escape lets the picked ones go.
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape" && picking) {
      event.stopPropagation();
      setChosen(noSelection);
      return;
    }
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step === 0 || !(event.target instanceof HTMLElement) || !event.target.matches("[data-chat-open]")) return;
    event.preventDefault();
    const rows = [...(body.current?.querySelectorAll<HTMLElement>("[data-chat-open]") ?? [])];
    rows[rows.indexOf(event.target) + step]?.focus();
  };

  return (
    <aside aria-label={t.title} data-chat-list="" className="flex h-full min-h-0 w-full flex-col overflow-hidden">
      <header className="flex h-12 shrink-0 items-center gap-1 border-b border-dp-line px-2">
        {head}
        {archive ? (
          <>
            <Button type="button" variant="ghost" size="sm" className="gap-1 px-1.5 font-normal text-dp-text-2 hover:text-dp-text" onClick={() => actions.showArchive(false)}>
              <ChevronLeft aria-hidden />
              {t.archive.back}
            </Button>
            <h2 className="ml-auto pr-1.5 text-(length:--text-ui) font-medium text-dp-text">{t.archive.open}</h2>
          </>
        ) : (
          <>
            <span className="relative min-w-0 flex-1">
              <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-dp-text-2" />
              <Input
                type="text"
                role="searchbox"
                value={shown.query}
                aria-label={t.search}
                placeholder={t.search}
                onChange={(event) => actions.setQuery(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Escape" || shown.query === "") return;
                  event.stopPropagation();
                  actions.setQuery("");
                }}
                className="h-8 pl-7 text-(length:--text-ui)"
              />
            </span>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton label={t.startOne}>
                  <Plus />
                </IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={actions.newChat}>
                  <MessageSquarePlus />
                  {t.newChat}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={actions.newWorktreeChat}>
                  <FolderGit2 />
                  {t.newWorktreeChat}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
      </header>
      <div ref={body} onKeyDown={onKeyDown} className="min-h-0 flex-1 overflow-y-auto p-2">
        {archive ? (
          <>
            {archive.rows.length > 0 ? <ul>{archive.rows.map((one) => row(one))}</ul> : archive.state === "read" && <EmptyState>{t.archive.none}</EmptyState>}
            {archive.state === "failed" && <EmptyState>{t.archive.failed}</EmptyState>}
          </>
        ) : found ? (
          <>
            {found.chats.length > 0 && (
              <Part title={t.found.chats} count={found.chats.length}>
                <ul>{found.chats.map(({ row: one, ranges }) => row(one, { ranges }))}</ul>
              </Part>
            )}
            {found.messages.length > 0 && (
              <Part title={t.found.messages} count={found.messages.length}>
                <ul>{found.messages.map(({ row: one, snippet, ranges }) => row(one, { snippet: { text: snippet, ranges } }))}</ul>
              </Part>
            )}
            {found.state !== "done" ? (
              <EmptyState place="list" grace>
                {found.state === "searching" ? t.searching : t.searchFailed}
              </EmptyState>
            ) : (
              found.chats.length + found.messages.length === 0 && <EmptyState place="list">{t.nothingFound}</EmptyState>
            )}
          </>
        ) : list.sections.length > 0 ? (
          <>
            {list.sections.map((section) => (
              <Section key={section.id} section={section} row={row} />
            ))}
            {list.olderSettled > 0 && (
              <Button type="button" variant="ghost" size="sm" className="ml-6 font-normal text-dp-text-2 hover:text-dp-text" onClick={actions.showOlder}>
                {t.olderSettled(list.olderSettled)}
              </Button>
            )}
          </>
        ) : (
          shown.read && <EmptyState place="list">{t.none}</EmptyState>
        )}
      </div>
      {picking ? (
        <PickedBar ids={[...picked.ids]} shown={shown} clear={() => setChosen(noSelection)} {...menu} />
      ) : (
        !archive && (
          <footer className="flex shrink-0 items-center border-t border-dp-line p-1.5">
            <Button type="button" variant="ghost" size="sm" className="gap-2 px-2 font-normal text-dp-text-2 hover:text-dp-text" onClick={() => actions.showArchive(true)}>
              <Archive aria-hidden />
              {t.archive.open}
            </Button>
            {foot && <span className="ml-auto flex shrink-0 items-center gap-0.5">{foot}</span>}
          </footer>
        )
      )}
      {asking && <ChatListDialog asking={asking} shown={shown} change={menu.change} close={() => setAsking(null)} />}
    </aside>
  );
}

/** The sections put away until asked for: what is finished or asleep, counted on its heading. Kept over a start. */
const FOLDS_KEY = "dp.chat.list.open";
const FOLDED: readonly string[] = ["snoozed", "settled"];
function keptOpen(): string[] {
  try {
    const read: unknown = JSON.parse(localStorage.getItem(FOLDS_KEY) ?? "[]");
    return Array.isArray(read) ? read.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/** A part of the list under its heading. `fold`: its name where it is one that folds; it then opens by its heading. */
function Part({ title, count, fold, children }: { title: string; count: number; fold?: string; children: ReactNode }) {
  const [open, setOpen] = useState(() => fold === undefined || keptOpen().includes(fold));
  const flip = () => {
    setOpen(!open);
    try {
      localStorage.setItem(FOLDS_KEY, JSON.stringify(open ? keptOpen().filter((id) => id !== fold) : [...keptOpen(), fold]));
    } catch {
      // No storage: it holds until the list is drawn anew.
    }
  };
  const heading = (
    <>
      {title}
      <span className="font-mono font-normal tabular-nums">{count}</span>
    </>
  );
  return (
    <section data-list-part={fold} className={open ? "pb-3" : "pb-1"}>
      {fold === undefined ? (
        <h3 className="flex items-baseline gap-2 px-2 pb-1 text-xs font-medium text-dp-text-2">{heading}</h3>
      ) : (
        <h3>
          <button
            type="button"
            aria-expanded={open}
            onClick={flip}
            className="flex h-7 w-full items-center gap-2 rounded-md px-2 text-xs font-medium text-dp-text-2 outline-none transition-colors duration-(--dp-dur-fast) ease-(--dp-ease-out) hover:bg-dp-hover hover:text-dp-text focus-visible:ring-2 focus-visible:ring-dp-accent/70"
          >
            {heading}
            <ChevronRight aria-hidden className={cn("ml-auto size-3.5 transition-transform duration-(--dp-dur-fast) ease-(--dp-ease-out) motion-reduce:transition-none", open && "rotate-90")} />
          </button>
        </h3>
      )}
      {open && children}
    </section>
  );
}

function Section({ section: { id, count, blocks }, row }: { section: ListedSection; row: (one: ListedRow, more?: { namesGroup?: boolean }) => ReactNode }) {
  const t = useMessages(chatListMessages);
  return (
    <Part title={t.sections[id]} count={count} fold={FOLDED.includes(id) ? id : undefined}>
      {id === "settled" && <p className="px-2 pb-1.5 text-xs leading-4 text-pretty text-dp-text-2">{t.settledHow}</p>}
      {/* A block keeps its name when another chat comes first in it: by that chat's, every row was drawn anew. */}
      {blocks.map(({ group, rows }, at) =>
        group ? (
          <section key={group.id} aria-label={group.name} className="my-1 rounded-lg border border-dp-line">
            <h4 className="flex h-7 items-center gap-2 px-2 text-xs font-medium text-dp-text">
              <span className="flex w-4 justify-center">
                <Layers aria-hidden className="size-3.5 text-dp-text-2" />
              </span>
              <span className="truncate">{group.name}</span>
            </h4>
            <ul>{rows.map((one) => row(one))}</ul>
          </section>
        ) : (
          <ul key={`loose ${blocks.slice(0, at).filter((block) => !block.group).length}`}>{rows.map((one) => row(one, { namesGroup: id === "needs" }))}</ul>
        ),
      )}
    </Part>
  );
}

/** The changes most made to several chats, in words, the rest in the menu beside them. Of a change and its opposite, the first one that applies. */
const TOGETHER: readonly (readonly MenuId[])[] = [
  ["settle", "unsettle"],
  ["pin", "unpin"],
  ["archive", "unarchive"],
];

/** What is done to the picked chats together. Each button acts on those of them it can change. */
function PickedBar({ ids, shown, clear, change, ask }: { ids: readonly string[]; shown: ChatListShown; clear: () => void } & MenuActions) {
  const t = useMessages(chatListMessages);
  const items = shown.menuOf(ids);
  const snooze = items.find(({ id, disabled }) => id === "snooze" && disabled === null);
  const quick = TOGETHER.flatMap((pair) => pair.flatMap((id) => items.find((item) => item.id === id && item.disabled === null) ?? []).slice(0, 1));
  return (
    <footer data-picked-bar="" className="flex shrink-0 flex-col gap-1 border-t border-dp-line p-2">
      <div className="flex items-center justify-between pl-2">
        <span role="status" className="text-(length:--text-ui) font-medium text-dp-text">
          {t.picked.count(ids.length)}
        </span>
        <Button type="button" variant="ghost" size="sm" className="font-normal text-dp-text-2 hover:text-dp-text" onClick={clear}>
          {t.picked.clear}
        </Button>
      </div>
      <div className="flex items-center gap-1">
        {quick.map(({ id, ids: able }) => (
          <Button key={id} type="button" variant="outline" size="sm" onClick={() => change(able, { type: id as "settle" })}>
            {t.menu[id]}
          </Button>
        ))}
        {snooze && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="outline" size="sm">
                {t.menu.snooze}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top">
              <SnoozeItems ids={snooze.ids} change={change} ask={ask} />
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label={t.menuOf(t.picked.count(ids.length))} className="ml-auto">
              <Ellipsis />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="end">
            <ChatMenuItems items={items} shown={shown} change={change} ask={ask} />
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </footer>
  );
}
