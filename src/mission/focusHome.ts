import { createContext, useContext } from "react";

/** What in the panel takes the keyboard back: the foot's first enabled control, else the status line. */
const FOOT_CONTROL = "[data-mission-foot] button:not(:disabled), [data-mission-foot] input:not(:disabled)";
const STATUS = "[data-mission-status]";

/**
 * The keyboard's way home in a Fleet's panel `panel`, once an answer took its control away: Land, Not now, Open, Apply,
 * Decline, Clean up go with their question, and Launch is disabled while the team forms. A focus lost with them falls
 * to the page, and a key typed next reaches the canvas, where Backspace deletes the selection. It goes to the foot's
 * first enabled control, the next thing to do, else to the status line, which keeps its keys from the canvas.
 * Nothing moves when something else holds the keyboard: a field, a terminal, a control still there.
 */
export function focusHome(panel: HTMLElement | null): void {
  if (!panel?.isConnected) return;
  const active = document.activeElement as HTMLElement | null;
  const lost = !active || active === document.body || !active.isConnected || (active as HTMLButtonElement).disabled === true;
  if (!lost) return;
  const home = panel.querySelector<HTMLElement>(FOOT_CONTROL) ?? panel.querySelector<HTMLElement>(STATUS);
  home?.focus({ preventScroll: true });
}

/**
 * Runs `answer`, then sends the keyboard home in the panel once the screen changed, and once more when an answer that
 * waits settles, only if what held the keyboard after the first look has gone since (its prompt closed late): a click
 * elsewhere meanwhile, on the canvas, is the user's, and the keyboard is not pulled back to the panel seconds later.
 */
export type KeepFocus = (answer: () => unknown) => void;

export function keepFocusIn(panel: () => HTMLElement | null, frame: (run: () => void) => void = requestAnimationFrame): KeepFocus {
  return (answer) => {
    const result = answer();
    let held: Element | null = null;
    frame(() => {
      focusHome(panel());
      held = document.activeElement;
    });
    if (!(result instanceof Promise)) return;
    const settled = () =>
      frame(() => {
        const stays = held !== null && held !== document.body && held.isConnected && (held as HTMLButtonElement).disabled !== true;
        if (!stays) focusHome(panel());
      });
    // Its failure is the answer's own to report: this only waits for it.
    void result.then(settled, settled);
  };
}

/** The panel's `keepFocusIn`, for its prompts (the gate's lives in `PhaseStrip`); outside a panel, the answer alone. */
export const FocusHome = createContext<KeepFocus>((answer) => void answer());

export const useKeepFocus = () => useContext(FocusHome);
