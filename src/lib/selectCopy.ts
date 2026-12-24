// Copy on select (the user, 2026-12-24: "copy on selecting should copy"): text selected with the mouse is copied when the
// mouse is let go, double and triple click included, with a small quiet "Copied" beside the pointer. Plain words: no
// app import here, as the Chat view's client (t3/bridge.ts) runs the same inside its frame.
//
// What is copied, and when:
// - only a selection made by the mouse in this press: a press that began where copying applies (`inScope`), the
//   selection changed while the button was down, and the button let go; a selection made by the keyboard, by an agent
//   or by the app itself has no such press;
// - never in a field (the message box, any input, a password above all) nor a selection that starts or ends in one;
// - never an empty or blank selection;
// - plain text as it reads: buttons, line numbers and what is hidden from reading are left out;
// - the selection stays as it is; Ctrl+C is left alone.
// A copy that fails says nothing: no "Copied" for a clipboard that did not take it.

/** What a selection made with the mouse needs from the place it is made in. */
export interface SelectCopyHost {
  /** The switch in Settings ("Copy selected text"), read at each release. */
  enabled: () => boolean;
  /** Whether a press on this element can start a copy: the conversation, not the canvas or a menu. */
  inScope: (element: Element) => boolean;
  /** Writes the text to the clipboard; rejects when it did not. */
  write: (text: string) => Promise<void>;
  /** The word shown once copied. */
  word: () => string;
  /** Whether an event is the person's (the browser's own `isTrusted`; a test's stand-in). */
  trusted?: (event: Event) => boolean;
}

const byPerson = (event: Event) => event.isTrusted;

/** Fields: selecting there is for editing. A password field above all. */
export const FIELD = 'input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"], [role="textbox"]';
/** Left out of the text copied: what a reader does not read as the text (buttons, line numbers, icons, marks). */
export const NOT_TEXT = 'button, [role="button"], svg, input, textarea, select, [aria-hidden="true"], .select-none, [data-no-copy]';

const elementOf = (node: Node | null): Element | null => (node === null ? null : node instanceof Element ? node : node.parentElement);
export const inField = (node: Node | null): boolean => elementOf(node)?.closest(FIELD) != null;

/**
 * The text of `selection` as it reads, without buttons, line numbers or hidden marks; "" for none. Each range is copied
 * into a box off screen, laid out under the element it was cut from (a code block keeps its lines), and read as shown.
 */
export function selectionText(selection: Selection, doc: Document = document): string {
  if (selection.rangeCount === 0 || selection.isCollapsed) return "";
  const parts: string[] = [];
  for (let i = 0; i < selection.rangeCount; i++) {
    const range = selection.getRangeAt(i);
    const fragment = range.cloneContents();
    for (const element of fragment.querySelectorAll(NOT_TEXT)) element.remove();
    const home = elementOf(range.commonAncestorContainer);
    // The element it was cut from, without its children: its way of laying text out (lines, spaces) holds.
    const box = (home?.cloneNode(false) as HTMLElement | undefined) ?? doc.createElement("div");
    box.removeAttribute("id");
    box.append(fragment);
    const shelf = doc.createElement("div");
    shelf.setAttribute("aria-hidden", "true");
    shelf.style.cssText = "position:fixed;left:-100000px;top:0;width:800px;opacity:0;pointer-events:none;contain:strict;height:1px;overflow:hidden";
    shelf.append(box);
    doc.body.append(shelf);
    // innerText reads it as laid out; where nothing lays out (a test's page), its plain text.
    const text = typeof box.innerText === "string" && box.innerText !== "" ? box.innerText : (box.textContent ?? "");
    shelf.remove();
    parts.push(text);
  }
  return parts.join("\n").replace(/\u00a0/g, " ");
}

/** The small "Copied" beside the pointer: one at a time, gone in under a second. */
export function showCopied(doc: Document, x: number, y: number, word: string): void {
  const id = "dp-copied";
  doc.getElementById(id)?.remove();
  const tip = doc.createElement("div");
  tip.id = id;
  tip.setAttribute("role", "status");
  tip.setAttribute("aria-live", "polite");
  tip.setAttribute("data-copied", "");
  tip.textContent = word;
  const view = doc.defaultView;
  const width = view?.innerWidth ?? 10_000;
  const left = Math.max(4, Math.min(x + 12, width - 90));
  const top = Math.max(4, y - 30);
  // Its own style, written here: it shows in the app and in the Chat view's client alike, in their own colours.
  tip.style.cssText = [
    "position:fixed",
    `left:${left}px`,
    `top:${top}px`,
    "z-index:2147483647",
    "pointer-events:none",
    "padding:2px 8px",
    "border-radius:6px",
    "font:500 12px/18px var(--dp-font-ui, ui-sans-serif, system-ui, sans-serif)",
    "background:var(--dp-sticky-ground, var(--popover, #26262a))",
    "color:var(--dp-text, var(--popover-foreground, #f4f4f5))",
    "border:1px solid var(--dp-line, var(--border, rgba(128,128,128,.35)))",
    "box-shadow:0 2px 8px rgba(0,0,0,.18)",
    "opacity:1",
    "transition:opacity 160ms ease-out",
  ].join(";");
  doc.body.append(tip);
  const still = view?.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
  const fade = view?.setTimeout(() => {
    if (still) return tip.remove();
    tip.style.opacity = "0";
    view.setTimeout(() => tip.remove(), 200);
  }, 900);
  void fade;
}

/**
 * Watches `win` for selections made with the mouse, and copies each when the button is let go. Returns what stops it.
 */
export function watchSelectCopy(win: Window, host: SelectCopyHost): () => void {
  const doc = win.document;
  const trusted = host.trusted ?? byPerson;
  /** The press under way, when it began where copying applies, and whether the selection changed since. */
  let press: { changed: boolean } | null = null;
  const onDown = (event: PointerEvent) => {
    press = null;
    if (!trusted(event) || event.button !== 0 || event.pointerType !== "mouse") return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target || target.closest(FIELD) || !host.inScope(target)) return;
    press = { changed: false };
  };
  const onChange = () => {
    if (press) press.changed = true;
  };
  const onUp = (event: PointerEvent) => {
    const held = press;
    press = null;
    if (!held || !trusted(event) || event.button !== 0) return;
    const { clientX: x, clientY: y } = event;
    // After the browser's own work on the release: a double or triple click's word or line is selected by then.
    win.setTimeout(() => {
      if (!held.changed || !host.enabled()) return;
      const selection = win.getSelection();
      if (!selection || selection.isCollapsed || inField(selection.anchorNode) || inField(selection.focusNode)) return;
      const text = selectionText(selection, doc);
      if (!text.trim()) return;
      host.write(text).then(
        () => showCopied(doc, x, y, host.word()),
        () => undefined,
      );
    }, 0);
  };
  doc.addEventListener("pointerdown", onDown, true);
  doc.addEventListener("selectionchange", onChange);
  // On the window: a drag that began in the conversation and ends over anything else still copies what it selected.
  win.addEventListener("pointerup", onUp, true);
  return () => {
    doc.removeEventListener("pointerdown", onDown, true);
    doc.removeEventListener("selectionchange", onChange);
    win.removeEventListener("pointerup", onUp, true);
  };
}
