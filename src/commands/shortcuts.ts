/** The application's shortcuts, as the interface writes them. */
export type Shortcut = "Ctrl+Tab" | "Ctrl+Shift+Tab" | "Ctrl+P" | "Ctrl+Shift+P" | "Shift+Escape" | "Ctrl+Shift+A" | "Ctrl+G" | "Ctrl+Shift+G" | "Ctrl+Shift+B" | "Ctrl+Shift+M" | "Ctrl+Shift+T" | "Ctrl+,";

/** The key that opens the functions mode of the palette: where "Launch …" is found by keyboard, which the guide and the empty canvas name. */
export const FUNCTIONS_SHORTCUT: Shortcut = "Ctrl+Shift+P";

/**
 * Shortcuts of the canvas's selection: typed into a text field or a terminal (xterm's input is a
 * textarea), they are the field's or the agent's, never the canvas's.
 */
export const SELECTION_SHORTCUTS: ReadonlySet<Shortcut> = new Set<Shortcut>(["Ctrl+Shift+G"]);

/** A text field or a terminal's input: what is typed there is theirs. */
export function isTypedInto(target: EventTarget | null): boolean {
  return target instanceof Element && target.matches("input, textarea, select, [contenteditable]:not([contenteditable='false'])");
}

/** The part of a keydown event the shortcuts read. */
export type KeyLike = Pick<KeyboardEvent, "key" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey" | "repeat" | "isComposing">;

/** A held key repeats these only. */
const REPEATABLE: ReadonlySet<Shortcut> = new Set<Shortcut>(["Ctrl+Tab", "Ctrl+Shift+Tab"]);

function match(key: string, ctrl: boolean, shift: boolean): Shortcut | null {
  if (ctrl && key === "Tab") return shift ? "Ctrl+Shift+Tab" : "Ctrl+Tab";
  if (ctrl && key === "p") return shift ? "Ctrl+Shift+P" : "Ctrl+P";
  if (ctrl && shift && key === "a") return "Ctrl+Shift+A";
  if (ctrl && key === "g") return shift ? "Ctrl+Shift+G" : "Ctrl+G";
  // The git window. Free everywhere: a terminal is sent nothing for Ctrl+Shift+letter (xterm), a field and
  // Excalidraw have no Ctrl+Shift+B, nor the Code Studio's editor (Ctrl+B only).
  if (ctrl && shift && key === "b") return "Ctrl+Shift+B";
  // The command bar ("Message agents"), free for the same reasons.
  if (ctrl && shift && key === "m") return "Ctrl+Shift+M";
  // The last closed canvas, as a browser brings back a tab. Free for the same reasons: Excalidraw's T is a bare key.
  if (ctrl && shift && key === "t") return "Ctrl+Shift+T";
  // The Settings page, as in most editors. Free everywhere: no terminal input, field, Excalidraw tool or Code Studio keymap (Mod-s only) uses Ctrl+,.
  if (ctrl && !shift && key === ",") return "Ctrl+,";
  if (!ctrl && shift && key === "Escape") return "Shift+Escape";
  return null;
}

/**
 * The shortcut a keydown makes, if any. Letters are read
 * as printed (`key`, any case: P is P in AZERTY as in QWERTY); Alt, hence
 * AltGr, never makes a shortcut, nor does a key typed during an IME composition.
 */
export function shortcutOf(event: KeyLike): Shortcut | null {
  const shortcut = recognized(event);
  if (!shortcut || (event.repeat && !REPEATABLE.has(shortcut))) return null;
  return shortcut;
}

function recognized(event: KeyLike): Shortcut | null {
  // Chromium's autofill sends a keydown with no key at all: nobody's shortcut.
  if (typeof event.key !== "string" || event.isComposing || event.altKey || event.metaKey) return null;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  return match(key, event.ctrlKey, event.shiftKey);
}

/**
 * Excalidraw's eyedropper keys: I, Shift+G (fill) and Shift+S (stroke). The
 * canvas is transparent (the dot grid and its colour are painted under it), so
 * the dropper reads black there, shows it as a pale square that follows the
 * pointer, and a click sets that black as the fill, outside the pen's inks:
 * Excalidraw is never handed these keys. Compared as lowercase, as Excalidraw
 * folds Caps Lock: Caps Lock + I opens it too, Shift+I does not.
 */
export function isEyeDropperKey(event: KeyLike): boolean {
  if (typeof event.key !== "string" || event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return false;
  const key = event.key.toLowerCase();
  return event.shiftKey ? key === "g" || key === "s" : key === "i";
}

/** The shortcut a held key repeats while it does not repeat: consumed, not run. */
export function heldShortcutOf(event: KeyLike): Shortcut | null {
  const shortcut = recognized(event);
  return shortcut && event.repeat && !REPEATABLE.has(shortcut) ? shortcut : null;
}

/**
 * A modal dialog takes every key: ours (closing a node,
 * terminal options) and Excalidraw's, whose container only exists while open.
 */
export function isModalOpen(root: ParentNode = document): boolean {
  return root.querySelector('[data-slot="dialog-content"], .excalidraw-modal-container') !== null;
}
