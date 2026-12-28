/**
 * An answer counts only for what the person could read. When one question is answered, the next takes its place at once,
 * its buttons under the same pointer: the second click of a double click, or a held Enter, would answer it unread.
 *
 * So the buttons of what asks (`holdAnswers`, on the element that holds them) take a press only when:
 * - it began once this very question had been on screen for `ANSWER_HOLD_MS`; and
 * - it is not the rest of something else: a click of a double click that began on another button, a key held down.
 * Meanwhile they look not ready and say so (`aria-disabled`, read when one is reached: nothing is announced), and keep
 * their size and the keyboard. A button marked `INSTANT` is let through at once: one whose press changes nothing that
 * cannot be asked again (Cancel, Not now). A No that an agent hears is an answer as a Yes is, and waits too.
 *
 * Plain DOM, without React: the Chat view's own page takes it as well (`dp:answers`, t3/vite.config.ts).
 */

/** Past the longest usual double click (500 ms on Windows), and under the second at which a wait is felt as one. */
export const ANSWER_HOLD_MS = 700;

/** On the element while its buttons wait: what the look hangs on (index.css, t3/cohesive.css). */
export const HOLD_ATTRIBUTE = "data-answer-hold";

/** Spread on a button that needs no hold. */
export const INSTANT = { "data-answer-instant": "" } as const;

const BUTTON = "button, [role=button]";

let holdMs = ANSWER_HOLD_MS;
/** For the tests of what a press does, not of when it counts: 0 takes the wait away, and nothing else. */
export function setAnswerHold(ms: number = ANSWER_HOLD_MS): void {
  holdMs = ms;
}

/** The questions held, by name: for an answer given elsewhere than on a button in their box (a menu, a digit, the message field). */
const named = new Map<string, () => boolean>();
/** Whether the question `name` may be answered now: it was there long enough, and no key held down since before it is what answers. */
export const mayAnswer = (name: string): boolean => named.get(name)?.() ?? true;

/** Holds the buttons in `box` for a question that has just come. Returns what ends it; call it again for the next question. */
export function holdAnswers(box: HTMLElement, name?: string): () => void {
  const win = box.ownerDocument.defaultView ?? window;
  let waiting = holdMs > 0;
  /** Whether the pointer's last press began here in time; none was heard yet. */
  let pressed = false;
  /** Whether the Enter or Space that is down began too early, or repeats. */
  let staleKey = false;
  /** The button a run of quick clicks began on. */
  let first: Element | null = null;
  const marked: Element[] = [];

  const open = () => {
    waiting = false;
    box.removeAttribute(HOLD_ATTRIBUTE);
    for (const button of marked.splice(0)) button.removeAttribute("aria-disabled");
  };
  const onPointer = () => {
    pressed = !waiting;
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Enter" || event.key === " ") staleKey = waiting || event.repeat;
  };
  // Space presses its button as it comes up: the key is forgotten only after that click.
  const onKeyUp = () => {
    win.setTimeout(() => (staleKey = false));
  };
  const onClick = (event: MouseEvent) => {
    const button = event.target instanceof win.Element ? event.target.closest(BUTTON) : null;
    if (!button || button.hasAttribute("data-answer-instant")) return;
    // `detail` counts the clicks of a run; 0 is a key, or a program that presses for the person (a screen reader).
    if (event.detail === 1) first = button;
    const mine = event.detail === 0 ? !staleKey : pressed && first === button;
    if (!waiting && mine) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };

  if (waiting) {
    box.setAttribute(HOLD_ATTRIBUTE, "");
    for (const button of box.querySelectorAll(BUTTON)) {
      if (button.hasAttribute("aria-disabled") || button.hasAttribute("data-answer-instant")) continue;
      button.setAttribute("aria-disabled", "true");
      marked.push(button);
    }
  }
  const timer = win.setTimeout(open, holdMs);
  const free = () => !waiting && !staleKey;
  if (name !== undefined) named.set(name, free);
  // On the window, ahead of all: the canvas keeps presses and keys from what lies under its own listeners.
  win.addEventListener("pointerdown", onPointer, true);
  win.addEventListener("keydown", onKey, true);
  win.addEventListener("keyup", onKeyUp, true);
  box.addEventListener("click", onClick, true);
  return () => {
    win.clearTimeout(timer);
    open();
    if (name !== undefined && named.get(name) === free) named.delete(name);
    win.removeEventListener("pointerdown", onPointer, true);
    win.removeEventListener("keydown", onKey, true);
    win.removeEventListener("keyup", onKeyUp, true);
    box.removeEventListener("click", onClick, true);
  };
}
