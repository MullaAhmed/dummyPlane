/**
 * A page nobody sees is drawn no frame, so what waits for one (`requestAnimationFrame`) would wait until the window is
 * back: the canvas says that it is ready in one, and keeps its groups and wires in others, also for agents that open
 * meanwhile, and at a start with no window at all. While hidden, the frames go by a slow timer instead.
 */
export const HIDDEN_FRAME_MS = 200;

type Frames = Pick<Window, "requestAnimationFrame" | "cancelAnimationFrame">;

/** For the page's life, before anything asks for a frame. Returns what puts the browser's own back. */
export function keepFramesWhileHidden(win: Frames & { document: Document } = window): () => void {
  const { document } = win;
  const own = { ask: win.requestAnimationFrame, cancel: win.cancelAnimationFrame };
  const ask = own.ask.bind(win);
  const cancel = own.cancel.bind(win);
  /** Those not run yet, each with what takes it back. */
  const waiting = new Map<number, { run: FrameRequestCallback; stop: () => void }>();
  let last = 0;

  const place = (id: number, run: FrameRequestCallback) => {
    const go = (at: number) => {
      if (waiting.delete(id)) run(at);
    };
    if (document.visibilityState === "hidden") {
      const timer = setTimeout(() => go(performance.now()), HIDDEN_FRAME_MS);
      waiting.set(id, { run, stop: () => clearTimeout(timer) });
    } else {
      const frame = ask(go);
      waiting.set(id, { run, stop: () => cancel(frame) });
    }
  };
  // Those asked for before it was hidden, or on the timer when it is back.
  const move = () => {
    for (const [id, { run, stop }] of [...waiting]) {
      stop();
      place(id, run);
    }
  };

  win.requestAnimationFrame = (run) => {
    place(++last, run);
    return last;
  };
  win.cancelAnimationFrame = (id) => {
    waiting.get(id)?.stop();
    waiting.delete(id);
  };
  document.addEventListener("visibilitychange", move);
  return () => {
    document.removeEventListener("visibilitychange", move);
    win.requestAnimationFrame = own.ask;
    win.cancelAnimationFrame = own.cancel;
  };
}
