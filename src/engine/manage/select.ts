/*
 * Code from upstream v0.1.16, apps/web/src/threadSelectionStore.ts, without its store.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */

export interface Selection {
  ids: ReadonlySet<string>;
  anchor: string | null;
}

export const noSelection: Selection = { ids: new Set(), anchor: null };

/** Ctrl+click; the first one takes the open chat along. */
export function toggle(selection: Selection, id: string, openId?: string | null): Selection {
  const ids = new Set(selection.ids);
  if (ids.size === 0 && openId && openId !== id) ids.add(openId).add(id);
  else if (ids.has(id)) ids.delete(id);
  else ids.add(id);
  return { ids, anchor: ids.has(id) ? id : selection.anchor === id ? null : selection.anchor };
}

/** Shift+click. */
export function rangeTo(selection: Selection, id: string, order: readonly string[], openId?: string | null): Selection {
  const anchor = selection.ids.size === 0 ? (openId ?? null) : selection.anchor;
  const from = anchor === null ? -1 : order.indexOf(anchor);
  const to = order.indexOf(id);
  const ids = new Set(selection.ids);
  if (from < 0 || to < 0) return { ids: ids.add(id), anchor: id };
  for (const one of order.slice(Math.min(from, to), Math.max(from, to) + 1)) ids.add(one);
  return { ids, anchor };
}

export function keepListed(selection: Selection, order: readonly string[]): Selection {
  const ids = new Set([...selection.ids].filter((id) => order.includes(id)));
  const anchor = selection.anchor !== null && order.includes(selection.anchor) ? selection.anchor : null;
  return ids.size === selection.ids.size && anchor === selection.anchor ? selection : { ids, anchor };
}

/** The rows a drag over a row's action passes. */
export function sweep(order: readonly string[], from: string, to: string, canApply: (id: string) => boolean): string[] {
  const start = order.indexOf(from);
  const end = order.indexOf(to);
  if (start < 0 || end < 0) return [];
  return order.slice(Math.min(start, end), Math.max(start, end) + 1).filter(canApply);
}
