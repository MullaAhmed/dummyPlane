// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FeedRow } from "@/engine/feed";
import { BLOCK_ROWS } from "./blocks";
import { ChatBody } from "./ChatBody";
import { actionsOf, shownOf } from "./testShape";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const said = (n: number): FeedRow => ({ kind: "message", id: `m${n}`, entry: { kind: "message", id: `m${n}`, role: "user", text: `Message ${n}`, streaming: false, run: n, at: 0 } });
const LONG = Array.from({ length: 400 }, (_, i) => said(i + 1));
const actions = actionsOf();

let root: Root;
let host: HTMLDivElement;
/** What waits for the page to be at rest, run by hand. */
let resting: (() => void)[];
const rest = () => act(async () => resting.splice(0).forEach((run) => run()));

beforeEach(() => {
  resting = [];
  vi.stubGlobal("requestIdleCallback", (run: () => void) => resting.push(run));
  vi.stubGlobal("cancelIdleCallback", () => undefined);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

/** A box that scrolls, as happy-dom lays nothing out: `height` px of rows in 300 px. */
function sized(height: () => number) {
  const box = log() as HTMLElement;
  let top = 0;
  Object.defineProperties(box, { scrollHeight: { get: height, configurable: true }, clientHeight: { value: 300, configurable: true }, scrollTop: { get: () => top, set: (to: number) => (top = to), configurable: true } });
  const scroll = (to: number) =>
    act(async () => {
      top = to;
      box.dispatchEvent(new Event("scroll", { bubbles: true }));
    });
  return { scroll, top: () => top };
}

const draw = (rows: readonly FeedRow[]) => act(async () => root.render(<ChatBody shown={shownOf({ rows })} actions={actions} />));
const log = () => host.querySelector('[role="log"]')!;
const texts = () => [...host.querySelectorAll("[data-chat-user]")].map((each) => each.textContent);

describe("a long conversation read in part", () => {
  const part = (rows: readonly FeedRow[], more: boolean) => act(async () => root.render(<ChatBody shown={shownOf({ rows, more })} actions={actions} />));

  it("says there is more above, and reads it as one scrolls up to it, not before", async () => {
    vi.mocked(actions.earlier).mockClear();
    await part(LONG.slice(380), true);
    while (resting.length > 0) await rest();
    const box = sized(() => 2000);
    await box.scroll(1700);
    expect(actions.earlier).not.toHaveBeenCalled();
    await box.scroll(300);
    expect(actions.earlier).toHaveBeenCalled();
    vi.mocked(actions.earlier).mockClear();
    await act(async () => host.querySelector<HTMLButtonElement>("[data-chat-earlier] button")!.click());
    expect(actions.earlier).toHaveBeenCalledOnce();
  });

  it("leaves the reader at the words they were at when the older ones come above them", async () => {
    await part(LONG.slice(380), true);
    while (resting.length > 0) await rest();
    let height = 2000;
    const box = sized(() => height);
    await box.scroll(1700);
    await box.scroll(300);
    height = 9000;
    await part(LONG, false);
    while (resting.length > 0) await rest();
    expect(box.top()).toBe(7300);
    expect(texts()).toHaveLength(400);
    expect(host.querySelector("[data-chat-earlier]")).toBeNull();
  });
});

describe("a long conversation", () => {
  it("shows its end at once, and all the rest by itself, in order: nothing of it is left out of the page", async () => {
    await draw(LONG);
    const first = texts();
    expect(first.length).toBeLessThan(100);
    expect(first.at(-1)).toBe("Message 400");
    // Old words coming in are not read out as news.
    expect(log().getAttribute("aria-live")).toBe("off");
    let waits = 0;
    while (resting.length > 0) {
      await rest();
      waits++;
    }
    expect(waits).toBeLessThan(20);
    expect(texts()).toEqual(LONG.map((_, i) => `Message ${i + 1}`));
    expect(log().getAttribute("aria-live")).toBeNull();
  });

  it("does the same when it was empty until the engine said what it holds", async () => {
    await draw([]);
    await draw(LONG);
    expect(texts().length).toBeLessThan(100);
    while (resting.length > 0) await rest();
    expect(texts()).toHaveLength(400);
  });

  it("takes nothing away once it is drawn, whatever comes after", async () => {
    await draw(LONG);
    while (resting.length > 0) await rest();
    await draw([...LONG, ...Array.from({ length: 60 }, (_, i) => said(401 + i))]);
    expect(texts()).toHaveLength(460);
    expect(resting).toHaveLength(0);
  });

  it("is laid out and painted some rows at a time, each block by itself", async () => {
    await draw(LONG.slice(0, 30));
    const blocks = [...host.querySelectorAll<HTMLElement>('[class*="contain:layout_paint_style"]')];
    expect(blocks.map((block) => block.querySelectorAll("[data-chat-user]").length)).toEqual([BLOCK_ROWS, BLOCK_ROWS, BLOCK_ROWS, 6]);
  });

  it("hides nothing from a screen reader once it is whole: no row is skipped, hidden or taken out of the tree", async () => {
    await draw(LONG);
    while (resting.length > 0) await rest();
    // `content-visibility` takes what is out of sight out of Chrome's accessibility tree (160: 4 of 50 messages left in
    // it). No test here sees that tree, so what does it is kept out: the check in a browser is in the note "Part 8 speed".
    for (let each = host.querySelector("[data-chat-user]"); each && each !== host; each = each.parentElement) {
      for (const row of [each, ...(each.parentElement?.children ?? [])]) {
        // The message field beside them goes in a card with no room for a line of it (`ChatBody`): no message does.
        const classes = row.getAttribute("class")?.replace("[@container(max-height:5rem)]:hidden", "");
        expect(`${classes} ${row.getAttribute("style")}`).not.toMatch(/content-visibility|content-hidden|\binvisible\b|\bhidden\b/);
        expect(row.getAttribute("aria-hidden")).toBeNull();
      }
    }
    expect(log().querySelectorAll("[data-chat-user]")).toHaveLength(400);
  });

  it("leaves its reader where they are when its card goes out of view and comes back, and measures nothing meanwhile", async () => {
    let resized: () => void = () => undefined;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private readonly hear: () => void) {}
        // The conversation's own watch, not the field's under it (which refits the field to a new width).
        observe = (element: Element) => {
          if (element.closest('[role="log"]')) resized = this.hear;
        };
        unobserve = () => undefined;
        disconnect = () => undefined;
      },
    );
    await draw(LONG.slice(0, 20));
    const box = log() as HTMLElement;
    let [hidden, height, measured] = [false, 5000, 0];
    Object.defineProperties(box, {
      clientHeight: { get: () => (hidden ? 0 : 500) },
      scrollHeight: { get: () => (measured++, hidden ? 0 : height) },
      checkVisibility: { value: () => !hidden },
    });
    box.scrollTop = 4500;
    await act(async () => void box.dispatchEvent(new Event("scroll")));
    box.scrollTop = 1200;
    await act(async () => void box.dispatchEvent(new Event("scroll")));
    hidden = true;
    measured = 0;
    await act(async () => resized());
    await draw(LONG.slice(0, 21));
    expect(measured).toBe(0);
    hidden = false;
    await act(async () => resized());
    expect(box.scrollTop).toBe(1200);
    // One who was at its end still is, with what came meanwhile.
    box.scrollTop = 4500;
    await act(async () => void box.dispatchEvent(new Event("scroll")));
    hidden = true;
    await act(async () => resized());
    height = 5600;
    await draw(LONG.slice(0, 22));
    hidden = false;
    await act(async () => resized());
    expect(box.scrollTop).toBe(5600);
  });

  it("is watched for growing from its first row on, when it opened empty: words that stream in keep its end in sight", async () => {
    const watched: Element[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe = (element: Element) => watched.push(element);
        unobserve = () => undefined;
        disconnect = () => watched.splice(0);
      },
    );
    await draw([]);
    await draw(LONG.slice(0, 2));
    expect(watched.some((element) => element !== log() && element.contains(host.querySelector("[data-chat-user]")))).toBe(true);
  });
});

describe("a reply that is being written", () => {
  /** What watches the list grow (`ResizeObserver`), told by hand. */
  let grown: () => void;
  beforeEach(() => {
    grown = () => undefined;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private readonly hear: () => void) {}
        observe = (element: Element) => {
          if (element.closest('[role="log"]')) grown = this.hear;
        };
        unobserve = () => undefined;
        disconnect = () => undefined;
      },
    );
  });
  const latest = () => host.querySelector<HTMLButtonElement>("[data-chat-latest] button");
  /** A box whose `scrollTop` stops at its end, as a browser's does. */
  async function followed() {
    await draw(LONG.slice(0, 20));
    const box = log() as HTMLElement;
    const at = { height: 1000, top: 0 };
    Object.defineProperties(box, {
      scrollHeight: { get: () => at.height },
      clientHeight: { value: 300 },
      scrollTop: { get: () => at.top, set: (to: number) => (at.top = Math.max(0, Math.min(to, at.height - 300))) },
    });
    const scrolled = () => act(async () => void box.dispatchEvent(new Event("scroll")));
    const grow = (by: number) => {
      at.height += by;
      return act(async () => grown());
    };
    await grow(0);
    await scrolled();
    return { box, at, scrolled, grow };
  }

  it("is followed when words come before the browser tells of the scroll to its end", async () => {
    const { at, scrolled, grow } = await followed();
    await grow(100);
    // More words, laid out before the event of the scroll above.
    at.height += 200;
    await scrolled();
    expect(latest()).toBeNull();
    await grow(100);
    expect(at.top).toBe(at.height - 300);
  });

  it("is left alone by one who scrolls up, by however little, and followed again from Latest on", async () => {
    const { box, at, scrolled, grow } = await followed();
    box.scrollTop = at.top - 20;
    await scrolled();
    const here = at.top;
    await grow(100);
    await grow(100);
    expect(at.top).toBe(here);
    await act(async () => latest()!.click());
    expect(at.top).toBe(at.height - 300);
    at.height += 200;
    await scrolled();
    await grow(100);
    expect(latest()).toBeNull();
    expect(at.top).toBe(at.height - 300);
  });

  it("is gone back to when the reader sends a message from further up, not when an agent does", async () => {
    const { box, at, scrolled } = await followed();
    box.scrollTop = 100;
    await scrolled();
    const sent = (id: string, by?: "agent"): FeedRow => ({ kind: "message", id, entry: { kind: "message", id, role: "user", text: "Now", streaming: false, pending: true, ...(by ? { by } : {}), run: 99, at: 0 } });
    at.height += 100;
    await draw([...LONG.slice(0, 20), sent("theirs", "agent")]);
    expect(at.top).toBe(100);
    at.height += 100;
    await draw([...LONG.slice(0, 20), sent("theirs", "agent"), sent("mine")]);
    expect(at.top).toBe(at.height - 300);
    expect(latest()).toBeNull();
    // Once: the same message drawn again does not take the reader back.
    box.scrollTop = 100;
    await scrolled();
    await draw([...LONG.slice(0, 21), sent("theirs", "agent"), sent("mine")]);
    expect(at.top).toBe(100);
  });

  it("keeps what a press opened where it is", async () => {
    const { box, at, grow } = await followed();
    const here = at.top;
    await act(async () => void box.firstElementChild!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    await grow(400);
    expect(at.top).toBe(here);
    expect(latest()).not.toBeNull();
  });
});
