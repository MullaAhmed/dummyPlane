/*
 * What a button opens stands beside that button (the user, 2026-12-20): a dialog, the link list, the placement's hint.
 * The press is remembered here, from the pointer or from Enter and Space; anything else pressed or typed forgets it, so
 * a surface a shortcut, a command or an agent opens keeps its own place.
 */

import { FLOAT_INSET, TOP_ROW_HEIGHT } from "@/shell/layout";

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Press {
  box: Box;
  /** The pointer's place in the window; null for a press by the keyboard. */
  point: { x: number; y: number } | null;
}

/** How long a press stands for what opens after it: a menu closing and a quick read, not a later event. */
export const PRESS_LASTS = 1500;

const BUTTONS = 'button, [role="button"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]';

let last: (Press & { at: number }) | null = null;

function remember(target: EventTarget | null, point: Press["point"]) {
  const button = target instanceof Element ? target.closest(BUTTONS) : null;
  if (!button) {
    last = null;
    return;
  }
  const { left, top, right, bottom } = button.getBoundingClientRect();
  last = { box: { left, top, right, bottom }, point, at: Date.now() };
}

if (typeof document !== "undefined") {
  document.addEventListener("pointerdown", (e) => remember(e.target, { x: e.clientX, y: e.clientY }), true);
  document.addEventListener(
    "keydown",
    (e) => {
      // A modifier held is part of a shortcut to come, not a press of its own.
      if (e.key === "Shift" || e.key === "Control" || e.key === "Alt" || e.key === "Meta") return;
      remember(e.key === "Enter" || e.key === " " ? e.target : null, null);
    },
    true,
  );
}

/** The button just pressed, if one was. */
export function recentPress(): Press | null {
  return last && Date.now() - last.at <= PRESS_LASTS ? last : null;
}

/**
 * Where a box of `size` stands next to `anchor`: on its right, else its left, else under it, else over it, inside the
 * window and under the title bar.
 */
export function placeBeside(anchor: Box, size: { width: number; height: number }, view: { width: number; height: number }): { left: number; top: number } {
  const gap = 8;
  const maxLeft = view.width - size.width - FLOAT_INSET;
  const maxTop = view.height - size.height - FLOAT_INSET;
  const inside = (value: number, min: number, max: number) => Math.round(Math.max(min, Math.min(value, max)));
  const beside = anchor.right + gap <= maxLeft ? anchor.right + gap : anchor.left - gap - size.width >= FLOAT_INSET ? anchor.left - gap - size.width : null;
  if (beside !== null) return { left: Math.round(beside), top: inside(anchor.top, TOP_ROW_HEIGHT, maxTop) };
  const under = anchor.bottom + gap;
  const top = under <= maxTop ? under : anchor.top - gap - size.height;
  return { left: inside(anchor.left, FLOAT_INSET, maxLeft), top: inside(top, TOP_ROW_HEIGHT, maxTop) };
}
