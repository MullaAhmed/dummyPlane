import { useState, type KeyboardEvent } from "react";
import { ArrowDown, ArrowUp, Ellipsis, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { hideRow, moveRow, pinRow, showRow, unpinRow } from "@/menus/menuEdit";
import { setMenuLayout, useMenuLayouts, type SavedList } from "@/menus/menuLayout";
import { LIST_MENUS, menuDef, RING_MENUS, type MenuDef, type MenuId } from "@/menus/menus";
import { menusMessages } from "@/menus/messages";
import { useMenuEntries } from "@/menus/useMenuEntries";
import { IconButton } from "@/shell/buttons";
import { SectionTitle } from "../parts";
import { RingEditor } from "./menus/RingEditor";
import { Group, nameOfKey, ResetBar } from "./menus/shared";

/** One row of a menu: its name, why it is locked when it is, and what can be done to it. */
function Row({ def, menu, k, where }: { def: MenuDef; menu: MenuId; k: string; where: "pinned" | "menu" | "hidden" }) {
  const t = useMessages(menusMessages);
  const list = useMenuEntries(menu);
  const name = nameOfKey(k);
  const reason = def.locks[k];
  const apply = (saved: SavedList | null) => {
    if (saved) void setMenuLayout(menu, saved);
  };
  const move = (delta: -1 | 1) => apply(moveRow(list, k, delta));
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // Alt+Up and Alt+Down move the focused row, as the buttons do.
    if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    event.preventDefault();
    move(event.key === "ArrowUp" ? -1 : 1);
  };
  return (
    <li data-menu-row={k} className="flex min-h-8 items-center gap-2 rounded-md px-2 py-1 hover:bg-dp-hover" onKeyDown={onKeyDown}>
      <span className="min-w-0 flex-1">
        <span className={cn("block truncate text-(length:--text-ui) leading-5", where === "hidden" ? "text-dp-text-3" : "text-dp-text")}>{name}</span>
        {reason && (
          <span data-lock className="flex items-center gap-1 text-xs text-dp-text-2">
            <Lock aria-label={t.lockedLabel} className="size-3 shrink-0" />
            {reason}
          </span>
        )}
      </span>
      {where !== "hidden" && (
        <>
          <IconButton label={`${t.actions.up}: ${name}`} hint={t.actions.up} onClick={() => move(-1)}>
            <ArrowUp />
          </IconButton>
          <IconButton label={`${t.actions.down}: ${name}`} hint={t.actions.down} onClick={() => move(1)}>
            <ArrowDown />
          </IconButton>
        </>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton label={t.actions.label(name)} hint={t.actions.label(name)}>
            <Ellipsis />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {where === "pinned" ? (
            <DropdownMenuItem onSelect={() => apply(unpinRow(def, list, k))}>{t.actions.unpin}</DropdownMenuItem>
          ) : where === "menu" ? (
            <DropdownMenuItem onSelect={() => apply(pinRow(list, k))}>{t.actions.pin}</DropdownMenuItem>
          ) : null}
          {/* A locked row has no Hide: it is absent, not greyed. */}
          {where === "hidden" ? (
            <DropdownMenuItem onSelect={() => apply(showRow(def, list, k))}>{t.actions.show}</DropdownMenuItem>
          ) : (
            !reason && <DropdownMenuItem onSelect={() => apply(hideRow(def, list, k))}>{t.actions.hide}</DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}

/** The editor of one list menu. */
function MenuEditor({ menu }: { menu: MenuId }) {
  const t = useMessages(menusMessages);
  const def = menuDef(menu);
  const list = useMenuEntries(menu);
  const gear = menu === "menu.gear";
  return (
    <div data-menu-editor={menu} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
      <p className="text-(length:--text-ui) leading-5 text-dp-text-2">
        {t.intro} <kbd className="font-mono text-xs text-dp-text-3">{t.paletteKey}</kbd>
      </p>
      {list.pinned.length > 0 && (
        <Group label={t.groups.pinned}>
          {list.pinned.map((k) => (
            <Row key={k} def={def} menu={menu} k={k} where="pinned" />
          ))}
        </Group>
      )}
      {list.sections.map((section) => (
        <Group key={section.id} label={gear ? t.groups.inGear : t.groups.inMenu}>
          {section.keys.length === 0 ? <li className="px-2 text-xs text-dp-text-3">{t.none}</li> : section.keys.map((k) => <Row key={k} def={def} menu={menu} k={k} where="menu" />)}
        </Group>
      ))}
      {list.hidden.length > 0 && (
        <Group label={gear ? t.groups.notInGear : t.groups.hidden}>
          {list.hidden.map((k) => (
            <Row key={k} def={def} menu={menu} k={k} where="hidden" />
          ))}
        </Group>
      )}
      <ResetBar menu={menu} />
    </div>
  );
}

/**
 * Settings > Menus: the ten menus at the left, in two groups (the five rings, the five lists), the chosen one at the right.
 * A ring: its live preview, then its chips on the ring, in More and hidden. A list: pinned rows, its sections, what is
 * hidden. Every step is a button, a row's ⋯, or Alt+Up and Alt+Down on a row.
 */
export default function MenusSection() {
  const t = useMessages(menusMessages);
  const layouts = useMenuLayouts();
  const [menu, setMenu] = useState<MenuId>("ring.canvas");
  const pick = (id: MenuId) => (
    <Button
      key={id}
      type="button"
      variant="ghost"
      data-menu-pick={id}
      aria-current={menu === id ? "true" : undefined}
      onClick={() => setMenu(id)}
      className={cn("h-8 justify-start gap-2 px-2 font-normal", menu === id && "bg-dp-hover")}
    >
      <span className="min-w-0 flex-1 truncate text-left">{t.menus[id as keyof typeof t.menus]}</span>
      {id in layouts && <span className="rounded-sm border border-dp-line px-1.5 text-xs leading-5 text-dp-text-2">{t.changed}</span>}
    </Button>
  );
  return (
    <div className="flex min-h-0 flex-1">
      <nav aria-label={t.title} className="flex w-52 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-dp-line p-2">
        <SectionTitle className="px-2 pb-2">{t.title}</SectionTitle>
        <h4 className="dp-label px-2 pt-1">{t.navGroups.rings}</h4>
        {RING_MENUS.map(pick)}
        <h4 className="dp-label px-2 pt-3">{t.navGroups.menus}</h4>
        {LIST_MENUS.map(pick)}
      </nav>
      {RING_MENUS.includes(menu) ? <RingEditor key={menu} menu={menu} /> : <MenuEditor key={menu} menu={menu} />}
    </div>
  );
}
