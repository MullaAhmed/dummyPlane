// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WIRE_VERSION, type AppFrame } from "@/host/wire";
import { createLink, linkStore, standing, waitBefore, type Standing } from "./link";

class Socket {
  static all: Socket[] = [];
  readyState = 1;
  sent: unknown[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor() {
    Socket.all.push(this);
  }
  send = (text: string) => void this.sent.push(JSON.parse(text));
  close = () => this.cut();
  cut = () => {
    this.readyState = 3;
    this.onclose?.();
  };
  say = (frame: AppFrame) => this.onmessage?.({ data: JSON.stringify(frame) });
  hello = (more: object = {}) => this.say({ t: "hello", wire: WIRE_VERSION, page: 1, version: "1", rights: ["app"], ...more } as AppFrame);
}
const last = () => Socket.all[Socket.all.length - 1];
let why: Standing = "later";
let stop: () => void = () => undefined;
function start() {
  const link = createLink({ open: () => new Socket() as unknown as WebSocket, standing: async () => why });
  stop = link.start();
  return link;
}

beforeEach(() => {
  vi.useFakeTimers();
  Socket.all = [];
  why = "later";
  linkStore.setState({ state: "connecting" }, true);
});
afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("gives each answer to the call it is of, as the window gets it", async () => {
  const link = start();
  await expect(link.call("early")).rejects.toMatchObject({ kind: "io" });
  last().hello();
  const [value, bytes, refused, bare] = [link.call("a", { x: 1 }), link.call("b"), link.call("c"), link.call("d")];
  expect(last().sent[0]).toMatchObject({ t: "call", command: "a", args: { x: 1 } });
  const ids = last().sent.map((one) => (one as { id: number }).id);
  last().say({ t: "answer", id: ids[3], ok: false, error: { kind: "text", message: "no" } });
  last().say({ t: "answer", id: ids[2], ok: false, error: { kind: "outside", message: "not open" } });
  last().say({ t: "answer", id: ids[1], ok: true, bytes: btoa("hey") });
  last().say({ t: "answer", id: ids[0], ok: true, value: [1] });
  expect(await value).toEqual([1]);
  expect(new TextDecoder().decode((await bytes) as ArrayBuffer)).toBe("hey");
  await expect(refused).rejects.toEqual({ kind: "outside", message: "not open" });
  await expect(bare).rejects.toBe("no");
});

it("says at once that the PC is away, leaves no call waiting, and comes back by itself, later and later", async () => {
  const link = start();
  const arrived = vi.fn();
  link.onArrival(arrived);
  last().hello();
  const call = link.call("a");
  last().cut();
  expect(linkStore.getState().state).toBe("away");
  await expect(call).rejects.toMatchObject({ kind: "unanswered" });
  for (let tries = 0; tries < 4; tries++) {
    const count = Socket.all.length;
    await vi.advanceTimersByTimeAsync(waitBefore(tries) - 1);
    expect(Socket.all).toHaveLength(count);
    await vi.advanceTimersByTimeAsync(1);
    expect(Socket.all).toHaveLength(count + 1);
    last().cut();
    await vi.advanceTimersByTimeAsync(0);
  }
  expect([0, 1, 2, 3, 4, 20].map(waitBefore)).toEqual([250, 1000, 2000, 4000, 8000, 300_000]);
  // Someone looks: no wait goes on for them.
  link.now();
  last().hello({ page: 2 });
  expect(linkStore.getState()).toMatchObject({ state: "open", page: 2 });
  expect(arrived).toHaveBeenCalledTimes(2);
});

it("stops trying for a browser taken off the list, one for chats alone, and an older page", async () => {
  for (const one of ["removed", "chatsOnly"] as const) {
    why = one;
    start();
    last().cut();
    await vi.advanceTimersByTimeAsync(0);
    expect(linkStore.getState().state).toBe(one);
    const count = Socket.all.length;
    await vi.advanceTimersByTimeAsync(600_000);
    expect(Socket.all).toHaveLength(count);
    stop();
  }
  start();
  last().hello({ wire: WIRE_VERSION + 1 });
  expect(linkStore.getState().state).toBe("outdated");
});

it("does not wait for ever on a door that says nothing, nor on a call", async () => {
  const link = start();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(linkStore.getState().state).toBe("away");
  await vi.advanceTimersByTimeAsync(250);
  last().hello();
  const call = expect(link.call("slow")).rejects.toMatchObject({ message: "the PC did not answer in time" });
  await vi.advanceTimersByTimeAsync(30_000);
  await call;
});

it("reads why it is out from the address the chats' page asks", async () => {
  const says = (status: number, body?: object) => vi.stubGlobal("fetch", async () => new Response(body && JSON.stringify(body), { status }));
  says(401);
  expect(await standing()).toBe("removed");
  says(200, { rights: ["chats"] });
  expect(await standing()).toBe("chatsOnly");
  says(200, { rights: ["chats", "app"] });
  expect(await standing()).toBe("later");
  vi.stubGlobal("fetch", async () => Promise.reject(new Error("asleep")));
  expect(await standing()).toBe("later");
});
