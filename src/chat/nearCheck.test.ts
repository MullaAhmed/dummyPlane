// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatStore } from "@/engine/chatStore";
import { emptyChat, type ChatState } from "@/engine/reducer";
import { farStore } from "@/nodes/far/farZoom";

const logged: string[] = [];
vi.mock("@/app/log", () => ({ logInfo: (line: string) => void logged.push(line) }));
/** What a drawing anew does to the card, set by each test: by default, nothing. */
let onRedraw: () => void = () => undefined;
const redraws: string[] = [];
vi.mock("./redraw", () => ({ redrawCard: (id: string) => (redraws.push(id), onRedraw()) }));

const { faultOf, lookAt, redrawByHand, watchNear, LOOK_AFTER_MS, ONCE_PER_MS } = await import("./nearCheck");

const ID = "chat-node-1";

/** A rectangle, as the browser measures a box. */
const rect = (top: number, height: number, left = 0, width = 600) => ({ top, bottom: top + height, left, right: left + width, height, width, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
const measure = (element: Element, box: () => DOMRect) => Object.defineProperty(element, "getBoundingClientRect", { configurable: true, value: box });
const set = (element: Element, values: Record<string, number>) => {
  for (const [key, value] of Object.entries(values)) Object.defineProperty(element, key, { configurable: true, writable: true, value });
};

/**
 * A chat card as the canvas draws it: its log 400 px high at the top of the screen, holding `blocks` blocks of 100 px
 * from `firstAt` down, scrolled `scrollTop` of `scrollHeight`.
 */
function card({ blocks = 3, firstAt = 0, height = 400, width = 600, scrollTop = 0, scrollHeight = 300, visible = true } = {}) {
  const root = document.createElement("div");
  root.setAttribute("data-chat", "");
  root.setAttribute("data-terminal", ID);
  const log = document.createElement("div");
  log.setAttribute("role", "log");
  root.append(log);
  document.body.append(root);
  set(log, { clientHeight: height, clientWidth: width, scrollHeight });
  // As the browser keeps a scroll that is set: within its content.
  let top = scrollTop;
  Object.defineProperty(log, "scrollTop", { configurable: true, get: () => top, set: (value: number) => (top = Math.max(0, Math.min(value, scrollHeight - height))) });
  measure(log, () => rect(0, height, 0, width));
  measure(root, () => rect(0, height + 100, 0, width));
  Object.defineProperty(root, "checkVisibility", { configurable: true, value: () => visible });
  const fill = (count: number, from: number) => {
    log.replaceChildren();
    for (let i = 0; i < count; i++) {
      const block = document.createElement("div");
      block.setAttribute("data-feed-block", "");
      measure(block, () => rect(from + i * 100, 100));
      log.append(block);
    }
  };
  fill(blocks, firstAt);
  return { root, log, fill };
}

const holds = (entries: number, link: "ready" | "connecting" = "ready") => {
  chatStore.getState().update(ID, () => ({ ...emptyChat, entries: Array.from({ length: entries }, (_, i) => ({ kind: "notice", id: `e${i}`, text: "", run: 1, at: i })) }) as unknown as ChatState);
  chatStore.getState().setLink(ID, { state: link });
};

let now = 1_000_000;
const look = (root: HTMLElement, awayMs: number | null = 5_000) => lookAt(ID, root, awayMs, (now += ONCE_PER_MS + 1));

beforeEach(() => {
  logged.length = 0;
  redraws.length = 0;
  onRedraw = () => undefined;
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => setTimeout(() => run(0), 0));
  holds(6);
});
afterEach(() => {
  document.body.replaceChildren();
  chatStore.getState().drop(ID);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a chat card looked at once near", () => {
  it("says nothing when its conversation shows", async () => {
    expect(await look(card().root)).toBeNull();
    expect(logged).toEqual([]);
    expect(redraws).toEqual([]);
  });

  it("is not looked into when it should show nothing: hidden, not linked, or empty", async () => {
    expect(await look(card({ blocks: 0, visible: false }).root)).toBeNull();
    document.body.replaceChildren();
    holds(6, "connecting");
    expect(await look(card({ blocks: 0 }).root)).toBeNull();
    document.body.replaceChildren();
    holds(0);
    expect(await look(card({ blocks: 0 }).root)).toBeNull();
    expect(logged).toEqual([]);
  });

  it("with its rows gone: says so with figures only, and draws it anew", async () => {
    const { root, fill } = card({ blocks: 0 });
    onRedraw = () => fill(3, 0);
    expect(await look(root)).toBe("no rows drawn");
    expect(logged).toEqual([
      "chat chat-nod: empty once near (no rows drawn); entries 6, rows in sight 0 of 0 blocks, box 600x400, visible true, scroll 0 of 0, away 5 s, link ready",
      "chat chat-nod: put right by drawing it anew",
    ]);
    expect(redraws).toEqual([ID]);
  });

  it("with a box of no size: says so, and that drawing it anew did not help", async () => {
    const { root } = card({ height: 0 });
    expect(await look(root, null)).toBe("no size");
    expect(logged[0]).toMatch(/^chat chat-nod: empty once near \(no size\); .*box 600x0.*first showing/);
    expect(logged[1]).toMatch(/^chat chat-nod: still empty once drawn anew \(no size\); /);
  });

  it("scrolled past its end: laid out again, at its newest words, and not drawn anew", async () => {
    // Left past its end (its content shrank under it); setting it again keeps it within.
    const { root, log } = card({ scrollTop: 900, scrollHeight: 1000, blocks: 10 });
    expect(await look(root)).toBe("scroll past its end");
    expect(log.scrollTop).toBe(600);
    expect(logged[1]).toBe("chat chat-nod: put right by laying it out again");
    expect(redraws).toEqual([]);
  });

  it("with its rows all above the box: drawn anew when laying it out did not bring them", async () => {
    const { root, fill } = card({ blocks: 3, firstAt: -1000 });
    onRedraw = () => fill(3, 0);
    expect(await look(root)).toBe("no rows in sight");
    expect(logged[0]).toContain("rows in sight 0 of 3 blocks");
    expect(logged[1]).toBe("chat chat-nod: put right by drawing it anew");
  });

  it("is put right at most once a minute", async () => {
    const { root } = card({ blocks: 0 });
    const at = (now += ONCE_PER_MS * 10);
    await lookAt(ID, root, null, at);
    await lookAt(ID, root, null, at + ONCE_PER_MS - 1);
    expect(logged).toHaveLength(2);
    expect(redraws).toHaveLength(1);
    await lookAt(ID, root, null, at + ONCE_PER_MS);
    expect(logged).toHaveLength(4);
  });
});

describe("faultOf", () => {
  const well = { entries: 4, blocks: 2, inBox: 1, width: 600, height: 400, visible: true, scrollTop: 0, scrollMax: 100, awayMs: 0, link: "ready" };
  it("tells each fault, the first that holds", () => {
    expect(faultOf(well)).toBeNull();
    expect(faultOf({ ...well, width: 0 })).toBe("no size");
    expect(faultOf({ ...well, blocks: 0, inBox: 0 })).toBe("no rows drawn");
    expect(faultOf({ ...well, scrollTop: 500 })).toBe("scroll past its end");
    expect(faultOf({ ...well, inBox: 0 })).toBe("no rows in sight");
    expect(faultOf({ ...well, inBox: 0, link: "reconnecting" })).toBe("no rows in sight");
    expect(faultOf({ ...well, inBox: 0, link: "error" })).toBeNull();
  });
});

describe("watchNear", () => {
  let hear: IntersectionObserverCallback;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: IntersectionObserverCallback) {
          hear = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    farStore.setState({ far: false, step: 1 });
  });
  const sees = (inView: boolean) => hear([{ isIntersecting: inView } as IntersectionObserverEntry], {} as IntersectionObserver);

  it("looks a second after the card comes near, and not while nothing changes", () => {
    const seen: (number | null)[] = [];
    const stop = watchNear(ID, card().root, async (_id, _card, awayMs) => (seen.push(awayMs), null));
    sees(true);
    vi.advanceTimersByTime(LOOK_AFTER_MS - 1);
    expect(seen).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(seen).toEqual([null]);
    // Panned within sight: the observer says nothing new, and nothing is looked at.
    sees(true);
    vi.advanceTimersByTime(10 * LOOK_AFTER_MS);
    expect(seen).toHaveLength(1);
    // Far for 30 s, then near: looked at again, with how long it was away.
    farStore.setState({ far: true, step: 0.2 });
    vi.advanceTimersByTime(30_000);
    farStore.setState({ far: false, step: 1 });
    vi.advanceTimersByTime(LOOK_AFTER_MS);
    expect(seen).toEqual([null, 30_000]);
    stop();
  });

  it("leaving before the second is up calls the look off", () => {
    const seen: unknown[] = [];
    const stop = watchNear(ID, card().root, async () => (seen.push(1), null));
    sees(true);
    vi.advanceTimersByTime(LOOK_AFTER_MS / 2);
    sees(false);
    vi.advanceTimersByTime(10 * LOOK_AFTER_MS);
    expect(seen).toEqual([]);
    stop();
  });
});

describe("Draw again", () => {
  it("draws the card anew and writes what the page said of it, and how many chats were on screen", () => {
    card();
    redrawByHand(ID);
    expect(redraws).toEqual([ID]);
    expect(logged).toEqual(["chat chat-nod: drawn again by hand; nothing wrong seen; entries 6, rows in sight 3 of 3 blocks, box 600x400, visible true, scroll 0 of 0, first showing, link ready; chats on screen 1"]);
  });
});
