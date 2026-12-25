import { Fragment, useRef, useState, type KeyboardEvent } from "react";
import { ArrowDown, ArrowUp, Ellipsis, Lock } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { hideRow, moveRow, pinRow, showRow, unpinRow } from "@/menus/menuEdit";
import { setMenuLayout, useMenuLayouts, type SavedList } from "@/menus/menuLayout";
import { LIST_MENUS, menuDef, RING_MENUS, type MenuDef, type MenuId } from "@/menus/menus";
import { menusMessages } from "@/menus/messages";
import { useMenuEntries } from "@/menus/useMenuEntries";
import { IconButton } from "@/shell/buttons";
import { MARK } from "@/agentPresets/Marks";
import { DETAIL, DETAIL_PAGE, LIST_GROUP_LABEL, LIST_PAGE, ListRow, SIDE_LIST, SIDE_ROWS } from "../parts";
import { RingEditor } from "./menus/RingEditor";
import { EDITOR_COLUMN, Group, nameOfKey, ResetBar } from "./menus/shared";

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
  // Hiding takes the row, and the keyboard with it: the row beside it gets the keyboard, else this one where it lands.
  const row = useRef<HTMLLIElement>(null);
  const beside = useRef<Element | null | undefined>(undefined);
  const hide = () => {
    beside.current = row.current?.nextElementSibling ?? row.current?.previousElementSibling ?? null;
    apply(hideRow(def, list, k));
  };
  const onCloseAutoFocus = (event: Event) => {
    if (beside.current === undefined) return;
    const next = beside.current ?? document.querySelector(`[data-menu-row="${k}"]`);
    beside.current = undefined;
    const button = [...(next?.querySelectorAll("button") ?? [])].at(-1);
    if (!button) return;
    event.preventDefault();
    button.focus();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // Alt+Up and Alt+Down move the focused row, as the buttons do.
    if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    event.preventDefault();
    move(event.key === "ArrowUp" ? -1 : 1);
  };
  return (
    <li ref={row} data-menu-row={k} className="flex min-h-8 items-center gap-2 rounded-md px-2 py-1 hover:bg-dp-hover" onKeyDown={onKeyDown}>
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
        <DropdownMenuContent align="end" onCloseAutoFocus={onCloseAutoFocus}>
          {where === "pinned" ? (
            <DropdownMenuItem onSelect={() => apply(unpinRow(def, list, k))}>{t.actions.unpin}</DropdownMenuItem>
          ) : where === "menu" ? (
            <DropdownMenuItem onSelect={() => apply(pinRow(list, k))}>{t.actions.pin}</DropdownMenuItem>
          ) : null}
          {/* A locked row has no Hide: it is absent, not greyed. */}
          {where === "hidden" ? (
            <DropdownMenuItem onSelect={() => apply(showRow(def, list, k))}>{t.actions.show}</DropdownMenuItem>
          ) : (
            !reason && <DropdownMenuItem onSelect={hide}>{t.actions.hide}</DropdownMenuItem>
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
  // The sections that hold a row: an emptied one draws no hairline, as in the menu.
  const shown = list.sections.filter((section) => section.keys.length > 0);
  return (
    <div className={DETAIL}>
    <div data-menu-editor={menu} className={DETAIL_PAGE}>
      <div className={EDITOR_COLUMN}>
      {list.pinned.length > 0 && (
        <Group label={t.groups.pinned}>
          {list.pinned.map((k) => (
            <Row key={k} def={def} menu={menu} k={k} where="pinned" />
          ))}
        </Group>
      )}
      {/* One group for what the menu holds, a hairline where the menu draws one between its sections: a heading per section,
          all four reading "In the menu", told nothing and hid where the hairlines fall (the Settings audit of 2026-12-11, COPY-01). */}
      <Group label={gear ? t.groups.inGear : t.groups.inMenu}>
        {shown.length === 0 ? (
          <li className="px-2 text-xs text-dp-text-3">{t.none}</li>
        ) : (
          shown.map((section, at) => (
            <Fragment key={section.id}>
              {at > 0 && <li role="separator" data-menu-rule className="mx-2 my-1 border-t border-dp-line" />}
              {section.keys.map((k) => (
                <Row key={k} def={def} menu={menu} k={k} where="menu" />
              ))}
            </Fragment>
          ))
        )}
      </Group>
      {list.hidden.length > 0 && (
        <Group label={gear ? t.groups.notInGear : t.groups.hidden}>
          {list.hidden.map((k) => (
            <Row key={k} def={def} menu={menu} k={k} where="hidden" />
          ))}
        </Group>
      )}
      <ResetBar menu={menu} />
      </div>
    </div>
    </div>
  );
}

/**
 * Settings > Menus: the ten menus down the left, in two groups (the five rings, the five lists), the chosen one at the right.
 * A ring: its live preview, then its chips on the ring, in More and hidden. A list: pinned rows, its sections, what is
 * hidden. Every step is a button, a row's ⋯, or Alt+Up and Alt+Down on a row. A "full" section as Agent presets is:
 * under the page's head, which names it and says what it does, the same list at the left (`SIDE_LIST`, `ListRow`).
 */
export default function MenusSection() {
  const t = useMessages(menusMessages);
  const layouts = useMenuLayouts();
  const [menu, setMenu] = useState<MenuId>("ring.canvas");
  const pick = (id: MenuId) => (
    <ListRow
      key={id}
      data-menu-pick={id}
      aria-current={menu === id ? "true" : undefined}
      chosen={menu === id}
      onClick={() => setMenu(id)}
      name={t.menus[id as keyof typeof t.menus]}
      nameAside={id in layouts && <span className={cn("shrink-0", MARK)}>{t.changed}</span>}
    />
  );
  return (
    <div className={LIST_PAGE}>
      <nav aria-label={t.title} className={cn(SIDE_LIST, SIDE_ROWS, "flex-none gap-0.5")}>
        <h4 className={LIST_GROUP_LABEL}>{t.navGroups.rings}</h4>
        {RING_MENUS.map(pick)}
        <h4 className={LIST_GROUP_LABEL}>{t.navGroups.menus}</h4>
        {LIST_MENUS.map(pick)}
      </nav>
      {RING_MENUS.includes(menu) ? <RingEditor key={menu} menu={menu} /> : <MenuEditor key={menu} menu={menu} />}
    </div>
  );
}
