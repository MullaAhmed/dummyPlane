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

const draw = (rows: readonly FeedRow[]) => act(async () => root.render(<ChatBody shown={shownOf({ rows })} actions={actions} />));
const log = () => host.querySelector('[role="log"]')!;
const texts = () => [...host.querySelectorAll("[data-chat-user]")].map((each) => each.textContent);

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

  it("is skipped by the browser where it is out of sight, some rows at a time", async () => {
    await draw(LONG.slice(0, 30));
    const blocks = [...host.querySelectorAll<HTMLElement>('[class*="content-visibility:auto"]')];
    expect(blocks.map((block) => block.querySelectorAll("[data-chat-user]").length)).toEqual([BLOCK_ROWS, BLOCK_ROWS, BLOCK_ROWS, 6]);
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
