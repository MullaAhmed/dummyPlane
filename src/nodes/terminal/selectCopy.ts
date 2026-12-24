import type { Terminal } from "@xterm/xterm";
import { showCopied, type SelectCopyHost } from "@/lib/selectCopy";

/**
 * Copy on select in a terminal (`@/lib/selectCopy` for the rest): xterm keeps its selection itself, out of the page's.
 * A press of the mouse's button on its screen, a selection that changed while it was down, the button let go: the
 * selection is copied, and "Copied" shows by the pointer. Where the program takes the mouse, a selection is made with
 * Shift held, as xterm does it, and copied the same. Its Ctrl+C is left as it is. Returns what stops it.
 */
export function copyTerminalSelection(term: Pick<Terminal, "hasSelection" | "getSelection" | "onSelectionChange">, screen: HTMLElement, host: Omit<SelectCopyHost, "inScope">): () => void {
  const win = screen.ownerDocument.defaultView;
  const trusted = host.trusted ?? ((event: Event) => event.isTrusted);
  // A stand-in xterm (a test's) may not tell its selection: nothing is copied from it.
  if (!win || typeof term.onSelectionChange !== "function") return () => undefined;
  let press: { changed: boolean } | null = null;
  const changes = term.onSelectionChange(() => {
    if (press) press.changed = true;
  });
  const onDown = (event: PointerEvent) => {
    press = trusted(event) && event.button === 0 && event.pointerType === "mouse" ? { changed: false } : null;
  };
  const onUp = (event: PointerEvent) => {
    const held = press;
    press = null;
    if (!held || !trusted(event) || event.button !== 0) return;
    const { clientX: x, clientY: y } = event;
    win.setTimeout(() => {
      if (!held.changed || !host.enabled() || !term.hasSelection()) return;
      const text = term.getSelection();
      if (!text.trim()) return;
      host.write(text).then(
        () => showCopied(screen.ownerDocument, x, y, host.word()),
        () => undefined,
      );
    }, 0);
  };
  screen.addEventListener("pointerdown", onDown, true);
  // On the window: a selection dragged out of the terminal still ends there.
  win.addEventListener("pointerup", onUp, true);
  return () => {
    changes.dispose();
    screen.removeEventListener("pointerdown", onDown, true);
    win.removeEventListener("pointerup", onUp, true);
  };
}
