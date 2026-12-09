import { toastError } from "@/lib/errorToast";
import { createStore, useStore } from "zustand";
import { messages } from "@/i18n";
import { getSetting, setSetting } from "@/ipc/db";
import { appMessages } from "@/app/messages";
import { keysOf, menuDef, MENU_IDS, RING_PLACES, type MenuDef, type MenuId } from "./menus";

/**
 * What a person changed in a menu, by key: a ring's first level, its More and what it hides; a list's pinned rows, its
 * order and what it hides. Only changed menus are saved. Everything not named here is the default's, which may change
 * later without breaking a saved layout (`resolveRing`, `resolveList`).
 */
export interface SavedRing {
  ring: string[];
  more: string[];
  hidden: string[];
}
export interface SavedList {
  pinned: string[];
  order: string[];
  hidden: string[];
}
export type SavedLayout = SavedRing | SavedList;

export interface ResolvedRing {
  ring: string[];
  more: string[];
  hidden: string[];
}
export interface ResolvedList {
  pinned: string[];
  sections: { id: string; keys: string[] }[];
  hidden: string[];
}

const KEY = "menus.layout";
const VERSION = 1;

const strings = (value: unknown): string[] => (Array.isArray(value) ? [...new Set(value.filter((v): v is string => typeof v === "string"))] : []);

/**
 * Puts the default keys a saved list does not mention back, each after its nearest default predecessor that is in the
 * list, else at the start: a default that moved, or a new one, lands where the default puts it.
 */
function mergeDefaults(saved: string[], defaults: readonly string[], present: ReadonlySet<string>): string[] {
  const out = [...saved];
  defaults.forEach((key, i) => {
    if (present.has(key)) return;
    const before = defaults
      .slice(0, i)
      .reverse()
      .find((k) => out.includes(k));
    out.splice(before === undefined ? 0 : out.indexOf(before) + 1, 0, key);
    present = new Set([...present, key]);
  });
  return out;
}

/** A ring as the layout shapes it: unknown keys gone, new defaults merged in, hidden ones out, capacity kept. */
export function resolveRing(def: MenuDef, saved?: Partial<SavedRing>): ResolvedRing {
  const valid = new Set(keysOf(def));
  const clean = (list: unknown) => strings(list).filter((k) => valid.has(k));
  if (!saved) return { ring: [...def.ring], more: [...def.more], hidden: def.pool.map((p) => p.key) };
  const hidden = clean(saved.hidden);
  const ring = clean(saved.ring).filter((k) => !hidden.includes(k));
  const more = clean(saved.more).filter((k) => !hidden.includes(k) && !ring.includes(k));
  const mentioned = new Set([...ring, ...more, ...hidden]);
  // A default the saved layout does not know goes after its predecessor, in the tier the default puts it.
  const newRing = mergeDefaults(ring, def.ring, mentioned);
  const mentionedRing = new Set([...newRing, ...more, ...hidden]);
  const newMore = mergeDefaults(more, def.more, mentionedRing);
  // Pool entries nothing mentions are hidden, ready to be shown.
  const unseen = def.pool.map((p) => p.key).filter((k) => ![...newRing, ...newMore, ...hidden].includes(k));
  const out = { ring: newRing, more: newMore, hidden: [...hidden, ...unseen] };
  return fitRing(out);
}

/** A ring holds 8 places, or 7 while More holds anything: what does not fit goes to the front of More. */
export function fitRing(layout: ResolvedRing): ResolvedRing {
  const ring = [...layout.ring];
  const more = [...layout.more];
  const room = () => (more.length > 0 ? RING_PLACES - 1 : RING_PLACES);
  while (ring.length > room()) more.unshift(ring.pop()!);
  return { ring, more, hidden: layout.hidden };
}

/** A list menu as the layout shapes it: pinned rows first, each section in its saved order, hidden ones out, locked ones kept. */
export function resolveList(def: MenuDef, saved?: Partial<SavedList>): ResolvedList {
  const valid = new Set(keysOf(def));
  const clean = (list: unknown) => strings(list).filter((k) => valid.has(k));
  const locked = new Set(Object.keys(def.locks));
  const hidden = saved ? clean(saved.hidden).filter((k) => !locked.has(k)) : [];
  const pinned = saved ? clean(saved.pinned).filter((k) => !hidden.includes(k)) : [];
  const order = saved ? clean(saved.order) : [];
  // The pool's entries the person showed join their section; the ones nothing shows are hidden.
  const shown = (key: string) => order.includes(key) || pinned.includes(key);
  const sections = def.sections.map((section) => {
    const own = [...section.keys, ...def.pool.filter((p) => p.section === section.id && shown(p.key)).map((p) => p.key)];
    const inOrder = order.filter((k) => own.includes(k) && !hidden.includes(k) && !pinned.includes(k));
    const present = new Set([...inOrder, ...hidden, ...pinned]);
    const merged = mergeDefaults(inOrder, own, present).filter((k) => !hidden.includes(k) && !pinned.includes(k));
    return { id: section.id, keys: merged };
  });
  const poolHidden = def.pool.map((p) => p.key).filter((k) => !shown(k) && !hidden.includes(k));
  return { pinned, sections, hidden: [...hidden, ...poolHidden] };
}

/** What the store keeps: the saved layouts of the menus a person changed. */
interface LayoutState {
  layouts: Partial<Record<MenuId, SavedLayout>>;
  /** Saved: a layout was set or reset by the person (read by the boot to know the store is ready). */
  loaded: boolean;
}

export const menuLayoutStore = createStore<LayoutState>()(() => ({ layouts: {}, loaded: false }));
export const useMenuLayouts = () => useStore(menuLayoutStore, (s) => s.layouts);

/** What a saved value says, shape-checked: unknown menus, a wrong shape or an unknown version keep the defaults. */
export function readLayouts(raw: unknown): Partial<Record<MenuId, SavedLayout>> {
  if (!raw || typeof raw !== "object") return {};
  const { version, menus } = raw as { version?: unknown; menus?: unknown };
  if (version !== VERSION || !menus || typeof menus !== "object") return {};
  const out: Partial<Record<MenuId, SavedLayout>> = {};
  for (const id of MENU_IDS) {
    const entry = (menus as Record<string, unknown>)[id] as Record<string, unknown> | undefined;
    if (!entry || typeof entry !== "object") continue;
    const def = menuDef(id);
    const valid = new Set(keysOf(def));
    const known = (list: unknown) => strings(list).filter((k) => valid.has(k));
    out[id] = def.kind === "ring" ? { ring: known(entry.ring), more: known(entry.more), hidden: known(entry.hidden) } : { pinned: known(entry.pinned), order: known(entry.order), hidden: known(entry.hidden) };
  }
  return out;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** At boot. An unreadable or unknown value keeps the defaults. */
export async function loadMenuLayout() {
  try {
    menuLayoutStore.setState({ layouts: readLayouts(await getSetting<unknown>(KEY)), loaded: true });
  } catch (error) {
    console.warn(`menus: ${message(error)}`);
    menuLayoutStore.setState({ loaded: true });
  }
}

async function save(layouts: Partial<Record<MenuId, SavedLayout>>) {
  const value = Object.keys(layouts).length === 0 ? null : { version: VERSION, menus: layouts };
  await setSetting(KEY, value).catch((error: unknown) => toastError(messages(appMessages).settingNotSaved, { error, next: messages(appMessages).settingForNow }));
}

/** A menu's layout changed. A layout the same as the default is no change: it is dropped. */
export async function setMenuLayout(id: MenuId, layout: SavedLayout) {
  const layouts = { ...menuLayoutStore.getState().layouts, [id]: layout };
  menuLayoutStore.setState({ layouts });
  await save(layouts);
}

/** One menu back to its default. */
export async function resetMenu(id: MenuId) {
  const { [id]: _gone, ...rest } = menuLayoutStore.getState().layouts;
  menuLayoutStore.setState({ layouts: rest });
  await save(rest);
}

/** Every menu back to its defaults. */
export async function resetAllMenus() {
  menuLayoutStore.setState({ layouts: {} });
  await save({});
}

/** The ring, as the person arranged it (or the default). */
export function ringOf(id: MenuId, layouts = menuLayoutStore.getState().layouts): ResolvedRing {
  return resolveRing(menuDef(id), layouts[id] as Partial<SavedRing> | undefined);
}

/** The list menu, as the person arranged it (or the default). */
export function listOf(id: MenuId, layouts = menuLayoutStore.getState().layouts): ResolvedList {
  return resolveList(menuDef(id), layouts[id] as Partial<SavedList> | undefined);
}
