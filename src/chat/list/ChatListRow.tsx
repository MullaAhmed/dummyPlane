import { createContext, memo, useContext, useRef, useState, type FocusEvent, type MouseEvent, type ReactNode } from "react";
import { Archive, CircleCheck, Ellipsis, Layers, Moon, SquareKanban } from "lucide-react";
import { Figures } from "@/components/Figures";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { MenuId } from "@/engine/manage/menu";
import type { TextRange } from "@/engine/manage/search";
import { isSnoozed } from "@/engine/manage/status";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { StatusDot } from "@/nodes/terminal/StatusDot";
import { IconButton } from "@/shell/buttons";
import { ChatMenuItems, MENU_ICONS, SnoozeItems, type MenuActions } from "./ChatListMenu";
import type { ListedRow } from "./listView";
import { chatListMessages } from "./messages";
import { PullMark } from "./PullMark";
import type { RowPull } from "./rowPull";
import type { ChatListShown } from "./shown";
import { dotOf, rowTime, stateWord, titleOf } from "./words";

type Found = { text: string; ranges: readonly TextRange[] };

export interface RowProps extends MenuActions {
  row: ListedRow;
  /** The moment the list was read at (ISO). */
  now: string;
  /** The chat on screen. */
  open: boolean;
  /** Its pull request, for a chat that has one. */
  pull?: RowPull;
  /** Some chats are picked: each row then shows its box. */
  picking: boolean;
  picked: boolean;
  /** A click on the row; with Ctrl or Shift it picks. The same functions for every row, and as long as the list is there. */
  press: (id: string, event: MouseEvent) => void;
  pick: (id: string) => void;
  /** In the needs-you section, out of its group's frame: the group is named on the row. */
  namesGroup?: boolean;
  /** What a search found in it: the words in its title, or in a message. */
  ranges?: readonly TextRange[];
  snippet?: Found;
}

/** What the menus of the rows read. Only the rows whose buttons are there follow it: the others draw none of it. */
export const ListShown = createContext<Pick<ChatListShown, "now" | "tags" | "groups" | "chatOf" | "menuOf"> | null>(null);

const sameRanges = (a: readonly TextRange[] = [], b: readonly TextRange[] = []) => a.length === b.length && a.every(({ start, end }, i) => start === b[i].start && end === b[i].end);
const sameFound = (a: Found | undefined, b: Found | undefined) => a === b || (a !== undefined && b !== undefined && a.text === b.text && sameRanges(a.ranges, b.ranges));
/** What a row says of the moment: its time, its word, whether it sleeps. */
const told = ({ row, now }: RowProps) => `${rowTime(row, now)} ${stateWord(row, now)} ${isSnoozed(row.chat, now)}`;

/** Nothing a person would see changed. The list is read anew whole at each news of one chat: that chat's row alone is drawn. */
function sameRow(a: RowProps, b: RowProps): boolean {
  const [was, is] = [a.row, b.row];
  return (
    was.chat === is.chat &&
    was.status === is.status &&
    was.unread === is.unread &&
    was.card?.name === is.card?.name &&
    was.card?.doing === is.card?.doing &&
    was.card?.column === is.card?.column &&
    a.open === b.open &&
    a.picking === b.picking &&
    a.picked === b.picked &&
    a.namesGroup === b.namesGroup &&
    a.pull?.number === b.pull?.number &&
    a.pull?.state === b.pull?.state &&
    a.pull?.others === b.pull?.others &&
    a.press === b.press &&
    a.pick === b.pick &&
    a.change === b.change &&
    a.ask === b.ask &&
    sameRanges(a.ranges, b.ranges) &&
    sameFound(a.snippet, b.snippet) &&
    (a.now === b.now && was.at === is.at ? true : told(a) === told(b))
  );
}

/** The quick changes on the row under the pointer, in place of its time. */
const QUICK: readonly MenuId[] = ["settle", "unsettle", "unsnooze", "unarchive"];

/**
 * A chat of the list. One to act on takes two lines: its name (its card's, where it has one) and since when, then its
 * state and its marks;
 * one at rest (snoozed, settled, archived) takes one. The state is a shape and a word, never a colour alone; amber and red are
 * for what needs the person; a title in bold has news not seen yet.
 */
export const ChatListRow = memo(function ChatListRow({ row, now, open, picking, picked, press, pick, namesGroup = false, ranges, snippet, pull, change, ask }: RowProps) {
  const t = useMessages(chatListMessages);
  const { chat, card, status, unread } = row;
  // Either menu open keeps the buttons drawn, whatever the pointer does: the menu hangs from its button.
  const [menu, setMenu] = useState<Menu>(null);
  /** The row is pointed at, or holds the keyboard: only then are its buttons there. They showed only then all along, and three buttons with their menus and hints on each of 500 rows were most of the list's work. */
  const [near, setNear] = useState(false);
  const root = useRef<HTMLLIElement>(null);
  const pointed = useRef(false);
  const leave = (focus: EventTarget | null) => {
    // With a menu open the keyboard is in the menu, and goes back to its button as it closes.
    if (menu === null && !pointed.current && !(focus instanceof Node && root.current?.contains(focus))) setNear(false);
  };
  const snoozed = isSnoozed(chat, now);
  const Rest = chat.archivedAt ? Archive : snoozed ? Moon : chat.settled && chat.pinnedAt === null ? CircleCheck : null;
  const title = titleOf(chat);
  const where = namesGroup && chat.group ? chat.group.name : card?.column;
  // An agent in a terminal says so, quietly, before its state.
  const word = card?.agent ? t.state.terminal(stateWord(row, now)) : stateWord(row, now);
  const aside = menu ? "hidden" : "group-focus-within/row:hidden group-hover/row:hidden";
  return (
    <li
      ref={root}
      data-chat-row={chat.id}
      data-state-of-chat={status}
      onContextMenu={(event) => {
        event.preventDefault();
        setNear(true);
        setMenu("all");
      }}
      onPointerEnter={() => {
        pointed.current = true;
        setNear(true);
      }}
      onPointerLeave={() => {
        pointed.current = false;
        leave(document.activeElement);
      }}
      onFocus={() => setNear(true)}
      onBlur={(event: FocusEvent) => leave(event.relatedTarget)}
      data-sub-agent={row.depth ? row.depth : undefined}
      className={cn(
        "group/row flex min-w-0 items-start gap-2 rounded-md py-1.5 pr-1.5 transition-[background-color] duration-(--dp-dur-fast) ease-(--dp-ease-out) hover:bg-dp-hover",
        // A sub-agent stands under its parent, one step in for each parent above it.
        !row.depth ? "pl-2" : row.depth === 1 ? "pl-6" : "pl-10",
        (picked || open) && "bg-dp-accent-soft hover:bg-dp-accent-soft",
      )}
    >
      <span className="flex h-5 w-4 shrink-0 items-center justify-center text-dp-text-2">
        {picking ? (
          <Checkbox checked={picked} aria-label={t.picked.pick(title)} onCheckedChange={() => pick(chat.id)} />
        ) : Rest ? (
          <Rest aria-hidden className="size-3.5" />
        ) : (
          <StatusDot state={dotOf(status)} />
        )}
      </span>
      <button
        type="button"
        data-chat-open=""
        aria-current={open ? "true" : undefined}
        onClick={(event) => press(chat.id, event)}
        className="-mx-1 flex min-w-0 flex-1 flex-col rounded-sm px-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70"
      >
        <span className="flex w-full min-w-0 items-baseline gap-2">
          <span className={cn("truncate text-(length:--text-ui) leading-5", Rest ? "text-dp-text-2" : "text-dp-text", unread && "font-semibold text-dp-text")}>
            <Marked text={title} ranges={ranges} />
          </span>
          {Rest && card?.doing && (
            <span data-chat-doing="" title={card.doing} className="min-w-0 shrink-[2] truncate text-xs text-dp-text-2">
              {card.doing}
            </span>
          )}
          {Rest && pull && <PullMark pull={pull} />}
          <span className={cn("ml-auto shrink-0 text-xs text-dp-text-2", aside)}>
            <Figures text={rowTime(row, now)} />
          </span>
        </span>
        {unread && <span className="sr-only">{t.unread}</span>}
        {Rest ? (
          <span className="sr-only">{word}</span>
        ) : (
          <span className="flex w-full min-w-0 items-center gap-2 text-xs leading-4 text-dp-text-2">
            <span data-chat-state="" className={cn("shrink-0 truncate", status === "approval" || status === "question" ? "text-dp-wait" : status === "failed" && "text-dp-danger")}>
              {word}
            </span>
            {/* What it is on, in its card's words: a name and a dot alone say nothing of the work. */}
            {card?.doing && (
              <span data-chat-doing="" title={card.doing} className="min-w-0 truncate">
                · {card.doing}
              </span>
            )}
            {(pull || card?.column || (namesGroup && chat.group)) && (
              <span className={cn("ml-auto flex shrink-0 items-center gap-2", aside)}>
                {pull && <PullMark pull={pull} word />}
                {(card?.column || (namesGroup && chat.group)) && (
                  // Beside a pull request the mark keeps its name to itself: the row's state is read first, and must fit.
                  <span title={pull ? where : undefined} className="flex max-w-32 items-center gap-1">
                    {namesGroup && chat.group ? <Layers aria-hidden className="size-3 shrink-0" /> : <SquareKanban aria-hidden className="size-3 shrink-0" />}
                    <span className={pull ? "sr-only" : "truncate"}>{where}</span>
                  </span>
                )}
              </span>
            )}
          </span>
        )}
        {snippet !== undefined && (
          <span className="w-full truncate text-xs leading-4 text-dp-text-2">
            <Marked text={snippet.text} ranges={snippet.ranges} />
          </span>
        )}
      </button>
      {near && <RowActions id={chat.id} title={title} menu={menu} setMenu={setMenu} change={change} ask={ask} />}
    </li>
  );
}, sameRow);

/** The menu of a row that is open: all its changes, or the times to snooze it until. */
type Menu = "all" | "snooze" | null;

/**
 * A row's buttons, in the place of its time and its marks, only while the row is pointed at or holds the keyboard: at
 * rest the title has all the room. Never taller than the title's line, so no row grows under the pointer.
 */
function RowActions({ id: chatId, title, menu, setMenu, change, ask }: { id: string; title: string; menu: Menu; setMenu: (menu: Menu) => void } & MenuActions) {
  const t = useMessages(chatListMessages);
  const shown = useContext(ListShown);
  if (!shown) return null;
  const items = shown.menuOf([chatId]);
  const quick = items.filter((item) => QUICK.includes(item.id) && item.disabled === null);
  const snooze = items.find((item) => item.id === "snooze" && item.disabled === null);
  return (
    <span data-row-actions="" className={cn("-my-1 shrink-0 items-center", menu ? "flex" : "hidden group-focus-within/row:flex group-hover/row:flex")}>
      {snooze && (
        <DropdownMenu open={menu === "snooze"} onOpenChange={(open) => setMenu(open ? "snooze" : null)}>
          <DropdownMenuTrigger asChild>
            <IconButton label={t.snooze.of(title)}>
              <Moon />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <SnoozeItems ids={snooze.ids} change={change} ask={ask} />
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {quick.map(({ id, ids }) => {
        const Icon = MENU_ICONS[id];
        return (
          <IconButton key={id} label={t.menu[id]} onClick={() => change(ids, { type: id as "settle" | "unsettle" | "unsnooze" | "unarchive" })}>
            <Icon />
          </IconButton>
        );
      })}
      <DropdownMenu open={menu === "all"} onOpenChange={(open) => setMenu(open ? "all" : null)}>
        <DropdownMenuTrigger asChild>
          <IconButton label={t.menuOf(title)}>
            <Ellipsis />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <ChatMenuItems items={items} shown={shown} change={change} ask={ask} />
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}

/** A text with the searched words marked in it. */
export function Marked({ text, ranges = [] }: { text: string; ranges?: readonly TextRange[] }) {
  const parts: ReactNode[] = [];
  let from = 0;
  for (const { start, end } of ranges) {
    if (start < from) continue;
    parts.push(text.slice(from, start), <mark key={start} className="rounded-sm bg-dp-accent-soft text-inherit">{text.slice(start, end)}</mark>);
    from = end;
  }
  return (
    <>
      {parts}
      {text.slice(from)}
    </>
  );
}
