import { describe, expect, it, vi } from "vitest";
import { createTabSleep, SLEEP_AFTER_MS, type Clock } from "./sleep";

/** A clock moved by hand. */
function handClock() {
  let time = 0;
  let timers: { at: number; run: () => void; id: number }[] = [];
  let ids = 0;
  const clock: Clock = {
    now: () => time,
    later: (run, ms) => {
      const id = ++ids;
      timers.push({ at: time + ms, run, id });
      return id;
    },
    cancel: (id) => void (timers = timers.filter((timer) => timer.id !== id)),
  };
  const pass = (ms: number) => {
    time += ms;
    const due = timers.filter((timer) => timer.at <= time);
    timers = timers.filter((timer) => timer.at > time);
    for (const timer of due) timer.run();
  };
  return { clock, pass };
}

const bed = { url: "http://localhost:4291/", title: "A moving page", viewport: { _tag: "fill" } as const };

function setUp(close = vi.fn(async () => {})) {
  const { clock, pass } = handClock();
  return { sleep: createTabSleep(close, clock), close, pass };
}

const moving = (watch: { frame(): void }, pass: (ms: number) => void) => {
  for (let i = 0; i < 5; i += 1) {
    watch.frame();
    pass(100);
  }
};

describe("a tab left unseen", () => {
  it("sleeps a while after its last view went, when its page was moving: closed in the engine, kept to wake", () => {
    const { sleep, close, pass } = setUp();
    const watch = sleep.watch("t", "a");
    moving(watch, pass);
    watch.leave(bed);
    pass(SLEEP_AFTER_MS - 1);
    expect(close).not.toHaveBeenCalled();
    pass(1);
    expect(close).toHaveBeenCalledWith("t", "a");
    expect(sleep.all()).toEqual([{ threadId: "t", tabId: "a", ...bed }]);
  });

  it("stays awake when its page was still: a still page costs nothing", () => {
    const { sleep, close, pass } = setUp();
    const watch = sleep.watch("t", "a");
    watch.frame();
    watch.leave(bed);
    pass(SLEEP_AFTER_MS * 4);
    expect(close).not.toHaveBeenCalled();
  });

  it("stays awake when it is looked at again in time, or while another view still sees it", () => {
    const { sleep, close, pass } = setUp();
    const first = sleep.watch("t", "a");
    const second = sleep.watch("t", "a");
    moving(first, pass);
    first.leave(bed);
    pass(SLEEP_AFTER_MS * 2);
    expect(close).not.toHaveBeenCalled();
    moving(second, pass);
    second.leave(bed);
    pass(SLEEP_AFTER_MS / 2);
    const back = sleep.watch("t", "a");
    pass(SLEEP_AFTER_MS);
    expect(close).not.toHaveBeenCalled();
    back.leave(null);
  });

  it("never sleeps when it must not (a tab an agent opened), nor once forgotten", () => {
    const { sleep, close, pass } = setUp();
    const agents = sleep.watch("t", "agent");
    moving(agents, pass);
    agents.leave(null);
    const closed = sleep.watch("t", "a");
    moving(closed, pass);
    closed.leave(bed);
    sleep.forget("t", "a");
    pass(SLEEP_AFTER_MS * 2);
    expect(close).not.toHaveBeenCalled();
  });

  it("is not kept when the engine could not close it", async () => {
    const { sleep, pass } = setUp(vi.fn(async () => Promise.reject(new Error("gone"))));
    const heard = vi.fn();
    sleep.subscribe(heard);
    const watch = sleep.watch("t", "a");
    moving(watch, pass);
    watch.leave(bed);
    pass(SLEEP_AFTER_MS);
    expect(sleep.all()).toHaveLength(1);
    await new Promise((settled) => setTimeout(settled, 0));
    expect(sleep.all()).toEqual([]);
    expect(heard).toHaveBeenCalledTimes(2);
  });
});
