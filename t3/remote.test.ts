// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { connectRemote, inAppWindow, isRemote } from "./remote";

class Events {
  static CLOSED = 2;
  static all: Events[] = [];
  readyState = 1;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {
    Events.all.push(this);
  }
  say = (message: object) => this.onmessage?.({ data: JSON.stringify(message) });
  end = (state: number) => {
    this.readyState = state;
    this.onerror?.();
  };
}

const fetched = vi.fn();
const replace = vi.fn();
const win = { EventSource: Events, fetch: fetched, location: { replace }, setTimeout: (run: () => void, ms: number) => setTimeout(run, ms) } as unknown as Window & typeof globalThis;

beforeEach(() => {
  vi.useFakeTimers();
  Events.all = [];
  fetched.mockReset().mockResolvedValue({ ok: true, status: 204 });
  replace.mockReset();
});
afterEach(() => vi.useRealTimers());

it("is a browser's page only where its server wrote so, and never framed, but by the whole app of its own address", () => {
  const doc = (head: string) => new DOMParser().parseFromString(`<head>${head}</head>`, "text/html");
  const page = (head: string, framed: boolean | object) => {
    const made = { document: doc(head), location: { origin: "http://pc" } } as unknown as { parent: unknown; document: Document };
    made.parent = framed === true ? {} : framed || made;
    return made as unknown as Window;
  };
  expect(isRemote(page('<meta name="dp-remote" content="1">', false))).toBe(true);
  expect(isRemote(page('<meta name="dp-remote" content="1">', true))).toBe(false);
  expect(isRemote(page("", false))).toBe(false);
  const by = (origin: string, pathname: string) => ({ location: { origin, pathname } });
  expect(isRemote(page('<meta name="dp-remote" content="1">', by("http://pc", "/app/p/c")))).toBe(true);
  expect(isRemote(page('<meta name="dp-remote" content="1">', by("http://pc", "/apple")))).toBe(false);
  expect(isRemote(page('<meta name="dp-remote" content="1">', by("http://else", "/app/")))).toBe(false);
  // The window is beside its own frame alone.
  expect(inAppWindow(page("", true))).toBe(true);
  expect(inAppWindow(page("", false))).toBe(false);
  expect(inAppWindow(page(`<meta name="dp-remote" content="1">`, by("http://pc", "/app/p/c")))).toBe(false);
});

it("hears the app once the server knows it, and asks only what can be answered", () => {
  const take = vi.fn();
  const arrived = vi.fn();
  const remote = connectRemote(win, take, arrived);
  remote.tell({ route: "/early" });
  expect(remote.connected()).toBe(false);
  Events.all[0].say({ dp: "hello", page: 7 });
  Events.all[0].say({ dp: "agents", agents: [] });
  expect(arrived).toHaveBeenCalledTimes(1);
  expect(take.mock.calls).toEqual([[{ dp: "agents", agents: [] }]]);
  remote.tell({ layout: { key: "a", width: 1 } });
  remote.tell({ canvas: "thread" });
  expect(fetched).not.toHaveBeenCalled();
  remote.tell({ route: "/env/thread" });
  expect(fetched).toHaveBeenCalledWith("/dp/tell?page=7", expect.objectContaining({ method: "POST", body: '{"route":"/env/thread"}' }));
  remote.tell({ asked: { threadId: "t", key: "m1", answer: "aside" } });
  expect(fetched).toHaveBeenCalledTimes(2);
  remote.tell({ maySend: { threadId: "t", ask: 1 } });
  expect(fetched).toHaveBeenCalledTimes(3);
  // The question of a closing is the window's: a browser never asks for one.
  remote.tell({ close: ["t"] });
  expect(fetched).toHaveBeenCalledTimes(3);
});

it("waits for an app that is closed, and goes to pairing once taken off the list", async () => {
  const remote = connectRemote(win, vi.fn(), vi.fn());
  Events.all[0].say({ dp: "hello", page: 1 });
  // The browser tries again by itself.
  Events.all[0].end(0);
  await vi.advanceTimersByTimeAsync(3000);
  expect(fetched).not.toHaveBeenCalled();
  fetched.mockRejectedValueOnce(new Error("offline"));
  Events.all[0].end(2);
  expect(remote.connected()).toBe(false);
  await vi.advanceTimersByTimeAsync(3000);
  expect(Events.all).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(3000);
  expect(Events.all).toHaveLength(2);
  fetched.mockResolvedValueOnce({ ok: false, status: 401 });
  Events.all[1].end(2);
  await vi.advanceTimersByTimeAsync(3000);
  expect(replace).toHaveBeenCalledWith("/pair");
});
