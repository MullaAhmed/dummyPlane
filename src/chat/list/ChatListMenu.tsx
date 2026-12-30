import { Archive, ArchiveRestore, BellDot, CircleCheck, Layers, Moon, Pencil, Pin, PinOff, RotateCcw, Sun, Tag, Timer, TimerOff, Trash2, Ungroup, type LucideIcon } from "lucide-react";
import { Fragment, useMemo } from "react";
import {
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import type { Change } from "@/engine/manage/change";
import type { MenuId, MenuItem } from "@/engine/manage/menu";
import { pickSnooze, snoozeChoices } from "@/engine/manage/snooze";
import { useMessages } from "@/i18n";
import { chatListMessages } from "./messages";
import type { ChatListShown } from "./shown";
import { snoozeWords } from "./words";

export const MENU_ICONS: Record<MenuId, LucideIcon> = {
  pin: Pin,
  unpin: PinOff,
  settle: CircleCheck,
  unsettle: RotateCcw,
  snooze: Moon,
  unsnooze: Sun,
  markUnread: BellDot,
  rename: Pencil,
  tag: Tag,
  group: Layers,
  ungroup: Ungroup,
  autoSettleOn: Timer,
  autoSettleOff: TimerOff,
  archive: Archive,
  unarchive: ArchiveRestore,
  delete: Trash2,
};

/** What is asked in a dialog before the change: its chats, and the question. */
export interface Asking {
  about: "rename" | "tag" | "group" | "snooze" | "delete";
  ids: readonly string[];
}

/** The changes a menu entry makes at once; the others ask first, or open a menu of their own. */
const DIRECT: Partial<Record<MenuId, Change>> = {
  pin: { type: "pin" },
  unpin: { type: "unpin" },
  settle: { type: "settle" },
  unsettle: { type: "unsettle" },
  unsnooze: { type: "unsnooze" },
  markUnread: { type: "markUnread" },
  ungroup: { type: "group", group: null },
  autoSettleOn: { type: "autoSettle", enabled: true },
  autoSettleOff: { type: "autoSettle", enabled: false },
  archive: { type: "archive" },
  unarchive: { type: "unarchive" },
};

/** The entry after which a line is drawn: where the chat stands, what it is called, its group, then how it ends. */
const PARTS: readonly (readonly MenuId[])[] = [
  ["pin", "unpin", "settle", "unsettle", "snooze", "unsnooze"],
  ["rename", "markUnread", "tag", "group", "ungroup"],
  ["autoSettleOff", "autoSettleOn"],
  ["archive", "unarchive", "delete"],
];

export interface MenuActions {
  change: (ids: readonly string[], change: Change) => void;
  ask: (asking: Asking) => void;
}

/** The menu of one chat, or of several picked: the engine's own list of what it would take (`menuFor`), in words. */
/** `flat`: one group, no line inside it, as a card's "In the chat list" has them. */
export function ChatMenuItems({ items, shown, change, ask, flat }: { items: readonly MenuItem[]; shown: Pick<ChatListShown, "tags" | "groups" | "chatOf">; flat?: boolean } & MenuActions) {
  const parts = flat ? [items] : PARTS.map((part) => items.filter(({ id }) => part.includes(id))).filter((part) => part.length > 0);
  return parts.map((part, i) => (
    <Fragment key={part[0]?.id}>
      {i > 0 && <DropdownMenuSeparator />}
      {part.map((item) => (
        <Entry key={item.id} item={item} shown={shown} change={change} ask={ask} />
      ))}
    </Fragment>
  ));
}

function Entry({ item, shown, change, ask }: { item: MenuItem; shown: Pick<ChatListShown, "tags" | "groups" | "chatOf"> } & MenuActions) {
  const t = useMessages(chatListMessages);
  const Icon = MENU_ICONS[item.id];
  const { ids } = item;
  if (item.disabled !== null) {
    // Greyed with its reason under its name: a click would only be refused.
    return (
      <DropdownMenuItem disabled>
        <Icon aria-hidden />
        <span className="flex min-w-0 flex-col">
          {t.menu[item.id]}
          <span className="text-xs">{t.greyed[item.disabled]}</span>
        </span>
      </DropdownMenuItem>
    );
  }
  if (item.id === "snooze") {
    return (
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <Icon aria-hidden />
          {t.menu.snooze}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          <SnoozeItems ids={ids} change={change} ask={ask} />
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    );
  }
  if (item.id === "tag") {
    const all = (tag: string) => ids.every((id) => shown.chatOf(id)?.tags.includes(tag));
    return (
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <Icon aria-hidden />
          {t.menu.tag}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          {shown.tags.map((tag) => (
            <DropdownMenuCheckboxItem key={tag} checked={all(tag)} onCheckedChange={(tagged) => change(ids, { type: "tag", tag, tagged })}>
              {tag}
            </DropdownMenuCheckboxItem>
          ))}
          {shown.tags.length > 0 && <DropdownMenuSeparator />}
          <DropdownMenuItem onSelect={() => ask({ about: "tag", ids })}>{t.tag.add}</DropdownMenuItem>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    );
  }
  if (item.id === "group") {
    const within = (groupId: string) => ids.every((id) => shown.chatOf(id)?.group?.id === groupId);
    return (
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <Icon aria-hidden />
          {t.menu.group}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          {shown.groups.map((group) => (
            <DropdownMenuCheckboxItem key={group.id} checked={within(group.id)} onCheckedChange={(on) => change(ids, { type: "group", group: on ? group : null })}>
              {group.name}
            </DropdownMenuCheckboxItem>
          ))}
          {shown.groups.length > 0 && <DropdownMenuSeparator />}
          <DropdownMenuItem onSelect={() => ask({ about: "group", ids })}>{t.group.add}</DropdownMenuItem>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    );
  }
  const direct = DIRECT[item.id];
  const name = item.id === "delete" && ids.length > 1 ? t.deleteSeveral : t.menu[item.id];
  return (
    <DropdownMenuItem
      variant={item.id === "delete" ? "destructive" : "default"}
      onSelect={() => (direct ? change(ids, direct) : ask({ about: item.id === "delete" ? "delete" : "rename", ids }))}
    >
      <Icon aria-hidden />
      {name}
    </DropdownMenuItem>
  );
}

/** When it comes back: the usual times, with the hour each one means today, or a time of one's own. */
export function SnoozeItems({ ids, change, ask }: { ids: readonly string[] } & MenuActions) {
  const t = useMessages(chatListMessages).snooze;
  // As the menu opened: the hours beside the names must be the ones it picks.
  const choices = useMemo(() => snoozeChoices(new Date()), []);
  return (
    <>
      {choices.map((choice) => {
        const { name, time } = snoozeWords(choice);
        return (
          <DropdownMenuItem
            key={choice.id}
            onSelect={() => {
              const until = pickSnooze(choices, choice.id, new Date());
              if (until) change(ids, { type: "snooze", until });
            }}
          >
            {name}
            {time && <DropdownMenuShortcut>{time}</DropdownMenuShortcut>}
          </DropdownMenuItem>
        );
      })}
      <DropdownMenuItem onSelect={() => ask({ about: "snooze", ids })}>{t.custom}</DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuLabel className="text-xs font-normal text-dp-text-2">{t.early}</DropdownMenuLabel>
    </>
  );
}
