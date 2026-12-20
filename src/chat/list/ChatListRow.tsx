import { useState, type MouseEvent, type ReactNode } from "react";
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
import type { ChatListShown } from "./shown";
import { dotOf, rowTime, stateWord, titleOf } from "./words";

export interface RowProps extends MenuActions {
  row: ListedRow;
  shown: Pick<ChatListShown, "now" | "openId" | "tags" | "groups" | "chatOf" | "menuOf" | "pulls">;
  /** Some chats are picked: each row then shows its box. */
  picking: boolean;
  picked: boolean;
  /** A click on the row; with Ctrl or Shift it picks. */
  press: (event: MouseEvent) => void;
  pick: () => void;
  /** In the needs-you section, out of its group's frame: the group is named on the row. */
  namesGroup?: boolean;
  /** What a search found in it: the words in its title, or in a message. */
  ranges?: readonly TextRange[];
  snippet?: ReactNode;
}

/** The quick changes on the row under the pointer, in place of its time. */
const QUICK: readonly MenuId[] = ["settle", "unsettle", "unsnooze", "unarchive"];

/**
 * A chat of the list. One to act on takes two lines: its title and since when, then its agent, its state and its marks;
 * one at rest (snoozed, settled, archived) takes one. The state is a shape and a word, never a colour alone; amber and red are
 * for what needs the person; a title in bold has news not seen yet.
 */
export function ChatListRow({ row, shown, picking, picked, press, pick, namesGroup = false, ranges, snippet, change, ask }: RowProps) {
  const t = useMessages(chatListMessages);
  const { chat, card, status, unread } = row;
  const { now } = shown;
  // Either menu open keeps the buttons drawn, whatever the pointer does: the menu hangs from its button.
  const [menu, setMenu] = useState<"all" | "snooze" | null>(null);
  const snoozed = isSnoozed(chat, now);
  const Rest = chat.archivedAt ? Archive : snoozed ? Moon : chat.settled && chat.pinnedAt === null ? CircleCheck : null;
  const title = titleOf(chat);
  const pull = shown.pulls?.[chat.id];
  const where = namesGroup && chat.group ? chat.group.name : card?.column;
  const items = shown.menuOf([chat.id]);
  const quick = items.filter((item) => QUICK.includes(item.id) && item.disabled === null);
  const snooze = items.find((item) => item.id === "snooze" && item.disabled === null);
  const word = stateWord(row, now);
  const aside = menu ? "hidden" : "group-focus-within/row:hidden group-hover/row:hidden";
  return (
    <li
      data-chat-row={chat.id}
      data-state-of-chat={status}
      onContextMenu={(event) => {
        event.preventDefault();
        setMenu("all");
      }}
      className={cn(
        "group/row flex min-w-0 items-start gap-2 rounded-md py-1.5 pr-1.5 pl-2 transition-[background-color] duration-(--dp-dur-fast) ease-(--dp-ease-out) hover:bg-dp-hover",
        (picked || chat.id === shown.openId) && "bg-dp-accent-soft hover:bg-dp-accent-soft",
      )}
    >
      <span className="flex h-5 w-4 shrink-0 items-center justify-center text-dp-text-2">
        {picking ? (
          <Checkbox checked={picked} aria-label={t.picked.pick(title)} onCheckedChange={pick} />
        ) : Rest ? (
          <Rest aria-hidden className="size-3.5" />
        ) : (
          <StatusDot state={dotOf(status)} />
        )}
      </span>
      <button
        type="button"
        data-chat-open=""
        aria-current={chat.id === shown.openId ? "true" : undefined}
        onClick={press}
        className="-mx-1 flex min-w-0 flex-1 flex-col rounded-sm px-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70"
      >
        <span className="flex w-full min-w-0 items-baseline gap-2">
          <span className={cn("truncate text-(length:--text-ui) leading-5", Rest ? "text-dp-text-2" : "text-dp-text", unread && "font-semibold text-dp-text")}>
            <Marked text={title} ranges={ranges} />
          </span>
          {Rest && card && <span className="shrink-0 text-xs text-dp-text-3">{card.name}</span>}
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
            <span data-chat-state="" className={cn("truncate", status === "approval" || status === "question" ? "text-dp-wait" : status === "failed" && "text-dp-danger")}>
              {card ? `${card.name} · ${word}` : word}
            </span>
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
        {snippet !== undefined && <span className="w-full truncate text-xs leading-4 text-dp-text-2">{snippet}</span>}
      </button>
      {/* In the place of the time and the marks, only while the row is pointed at or holds the keyboard: at rest the title
          has all the room. Never taller than the title's line, so no row grows under the pointer. */}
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
    </li>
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
