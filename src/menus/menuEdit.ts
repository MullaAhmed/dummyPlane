import { resolveList, type ResolvedList, type SavedList } from "./menuLayout";
import type { MenuDef } from "./menus";

/*
 * What the person does to a list menu in Settings > Menus, as pure steps from the menu as it stands (a resolved list) to
 * the layout to save. Each returns null for a step that does not apply: hiding a locked row, moving past an end.
 */

/** The layout that says the list as it stands: its pinned rows, its sections' order, its hidden rows. */
export function toSaved(list: ResolvedList): SavedList {
  return { pinned: [...list.pinned], order: list.sections.flatMap((section) => section.keys), hidden: [...list.hidden] };
}

const without = (keys: readonly string[], key: string) => keys.filter((k) => k !== key);

/** Takes the row out of the menu. A locked row stays. */
export function hideRow(def: MenuDef, list: ResolvedList, key: string): SavedList | null {
  if (key in def.locks || list.hidden.includes(key)) return null;
  return toSaved({ pinned: without(list.pinned, key), sections: list.sections.map((s) => ({ ...s, keys: without(s.keys, key) })), hidden: [...list.hidden, key] });
}

/** Puts a hidden row back: where the default has it, or at the end of its section when it is the pool's. */
export function showRow(def: MenuDef, list: ResolvedList, key: string): SavedList | null {
  if (!list.hidden.includes(key)) return null;
  const home = def.pool.find((p) => p.key === key)?.section;
  const sections = list.sections.map((s) => (s.id === home ? { ...s, keys: [...s.keys, key] } : s));
  return toSaved({ pinned: list.pinned, sections, hidden: without(list.hidden, key) });
}

/** Puts the row at the top of the menu, in the Pinned block. */
export function pinRow(list: ResolvedList, key: string): SavedList | null {
  if (list.pinned.includes(key) || list.hidden.includes(key)) return null;
  return toSaved({ pinned: [...list.pinned, key], sections: list.sections.map((s) => ({ ...s, keys: without(s.keys, key) })), hidden: list.hidden });
}

/** Takes the row out of the Pinned block, back to its place in its section. */
export function unpinRow(def: MenuDef, list: ResolvedList, key: string): SavedList | null {
  if (!list.pinned.includes(key)) return null;
  const saved = toSaved({ ...list, pinned: without(list.pinned, key) });
  // A pool entry has no default place: it joins the end of its section.
  const home = def.pool.find((p) => p.key === key);
  return { ...saved, order: home ? [...saved.order, key] : saved.order };
}

/** One place up (-1) or down (+1), inside the Pinned block or the row's section. */
export function moveRow(list: ResolvedList, key: string, delta: -1 | 1): SavedList | null {
  const shift = (keys: readonly string[]) => {
    const at = keys.indexOf(key);
    const to = at + delta;
    if (at < 0 || to < 0 || to >= keys.length) return null;
    const out = [...keys];
    [out[at], out[to]] = [out[to]!, out[at]!];
    return out;
  };
  if (list.pinned.includes(key)) {
    const pinned = shift(list.pinned);
    return pinned ? toSaved({ ...list, pinned }) : null;
  }
  const section = list.sections.find((s) => s.keys.includes(key));
  const keys = section ? shift(section.keys) : null;
  return section && keys ? toSaved({ ...list, sections: list.sections.map((s) => (s === section ? { ...s, keys } : s)) }) : null;
}

/** Whether a saved layout says the same as the default: nothing to keep. */
export function isDefault(def: MenuDef, saved: SavedList): boolean {
  const a = resolveList(def, saved);
  const b = resolveList(def);
  return JSON.stringify(a) === JSON.stringify(b);
}
