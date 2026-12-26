// Inside the Chat view's client (bundled with t3/bridge.ts). A press that began in the page and is released outside it,
// over the app's own surface around the frame, is never heard by the page: the browser sends that release to the
// app. The page's drags (the sidebar's edge, a panel's) then never end: they follow the pointer with no button down, and
// cancel the size they had. So the page tells the app a press is on (`pressed`), the app tells the page where it saw
// the release (`dp: "release"`), and the page ends the press itself: a `pointerup` at that place, on the element that
// holds the pointer (the page's handles hold it from their press). A press released outside the window ends the same way at
// the pointer's first move back with no button down.

export interface PressTracker {
  /** The app saw the release at (x, y) of this page: ends the press, once, if the page still holds one. */
  release: (x: number, y: number) => void;
}

interface Press {
  id: number;
  type: string;
  target: Element;
}

export function holdPress(win: Window, tell: (message: Record<string, unknown>) => void): PressTracker {
  let press: Press | null = null;

  const release = (x: number, y: number) => {
    const held = press;
    if (!held) return;
    press = null;
    tell({ pressed: false });
    // Only a press the page holds the pointer for: another one was its own to end, and it has.
    if (!held.target.isConnected || !held.target.hasPointerCapture?.(held.id)) return;
    held.target.dispatchEvent(
      new PointerEvent("pointerup", { bubbles: true, cancelable: true, pointerId: held.id, pointerType: held.type, isPrimary: true, button: 0, buttons: 0, clientX: x, clientY: y }),
    );
  };

  win.addEventListener(
    "pointerdown",
    (event) => {
      if (event.button !== 0 || !(event.target instanceof Element)) return;
      press = { id: event.pointerId, type: event.pointerType, target: event.target };
      tell({ pressed: true });
    },
    true,
  );
  const over = (event: Event) => {
    if (!press || (event as PointerEvent).pointerId !== press.id) return;
    press = null;
    tell({ pressed: false });
  };
  win.addEventListener("pointerup", over, true);
  win.addEventListener("pointercancel", over, true);
  win.addEventListener(
    "pointermove",
    (event) => {
      if (press && event.pointerId === press.id && event.buttons === 0) release(event.clientX, event.clientY);
    },
    true,
  );
  return { release };
}
