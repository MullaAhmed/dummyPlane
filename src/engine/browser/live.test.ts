import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EngineSupervisor } from "../supervisor";
import { downloadFile, followBrowser, openPicture, uploadFiles } from "./live";
import type { BrowserTab } from "./tabs";

const tab = (tabId: string): BrowserTab => ({ threadId: "thread", tabId, navStatus: { _tag: "Success" }, canGoBack: false, canGoForward: false, runtime: "server", updatedAt: "2026-01-01T00:00:00.000Z" });

/** An engine that lists `sessions`, with its stream of events held by the test. */
function engine(sessions: BrowserTab[] = []) {
  const sent: string[] = [];
  let told: (value: unknown) => void = () => {};
  const call = vi.fn(async (tag: string, payload: { tabId?: string }) => {
    sent.push(tag);
    if (tag === "preview.list") return { sessions, serverEpoch: "a", revision: 1 };
    if (tag === "preview.close") throw new Error("busy");
    return tab(payload.tabId ?? "new");
  });
  const connection = {
    closed: false,
    call,
    stream: (tag: string, _payload: unknown, onValue: (value: unknown) => void) => {
      sent.push(tag);
      told = onValue;
      return { done: new Promise<void>(() => {}), cancel: () => {} };
    },
  };
  const supervisor = { connection, want: () => {}, onChange: () => () => {} } as unknown as EngineSupervisor;
  return { supervisor, call, sent, tell: (value: unknown) => told(value) };
}

describe("a chat's browser", () => {
  it("listens, then reads the tabs, and hears only its own chat", async () => {
    const at = engine([tab("a")]);
    const heard: string[][] = [];
    const browser = followBrowser("thread", (state) => heard.push(Object.keys(state.tabs)), at.supervisor);
    await vi.waitFor(() => expect(heard).toEqual([["a"]]));
    expect(at.sent).toEqual(["subscribePreviewEvents", "preview.list"]);
    at.tell({ type: "opened", threadId: "other", tabId: "x", serverEpoch: "a", revision: 2, snapshot: tab("x") });
    at.tell({ type: "opened", threadId: "thread", tabId: "b", serverEpoch: "a", revision: 3, snapshot: tab("b") });
    expect(Object.keys(browser.state().tabs)).toEqual(["a", "b"]);
    browser.stop();
    at.tell({ type: "closed", threadId: "thread", tabId: "b", serverEpoch: "a", revision: 4 });
    expect(heard).toHaveLength(2);
  });

  it("opens in the engine's own browser, resizes, and brings back a tab it could not close", async () => {
    const at = engine();
    const browser = followBrowser("thread", () => {}, at.supervisor);
    await vi.waitFor(() => expect(browser.state().listed).toBe(true));
    await browser.open({ url: "http://localhost:5173/" });
    expect(at.call).toHaveBeenCalledWith("preview.open", { threadId: "thread", url: "http://localhost:5173/", runtime: "server" });
    expect(browser.state().activeTabId).toBe("new");
    await browser.resize("new", { _tag: "fill" });
    expect(at.call).toHaveBeenCalledWith("preview.resize", { threadId: "thread", tabId: "new", viewport: { _tag: "fill" } });
    await expect(browser.close("new")).rejects.toThrow("busy");
    expect(browser.state().closing.size).toBe(0);
  });
});

class Socket extends EventTarget {
  static readonly OPEN = 1;
  static made: Socket[] = [];
  readyState = 0;
  binaryType = "";
  readonly url: string;
  constructor(url: string) {
    super();
    this.url = url;
    Socket.made.push(this);
  }
  send() {}
  close() {}
  open() {
    this.readyState = 1;
    this.dispatchEvent(new Event("open"));
  }
  drop() {
    this.readyState = 3;
    this.dispatchEvent(Object.assign(new Event("close"), { code: 1006, reason: "" }));
  }
}

describe("a tab's picture and its files", () => {
  let asked: { url: string; init: RequestInit }[] = [];
  let tickets = 0;
  const door = {
    at: async () => ({ url: "http://127.0.0.1:9/", token: "secret" }),
    fetch: (async (url: string, init: RequestInit) => {
      asked.push({ url, init });
      return url.endsWith("websocket-ticket") ? Response.json({ ticket: `t${(tickets += 1)}` }) : new Response("bytes");
    }) as typeof fetch,
  };
  const events = { onFrame: vi.fn(), onViewport: vi.fn(), onConnectedChange: vi.fn(), onFailed: vi.fn() };
  const target = { threadId: "thread", tabId: "tab", maxWidth: 640, maxHeight: 400 };

  beforeEach(() => {
    asked = [];
    tickets = 0;
    Socket.made = [];
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", Socket);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("opens with a ticket got by the token, and takes a new one when the socket is lost", async () => {
    const picture = openPicture(target, events, door);
    await vi.advanceTimersByTimeAsync(0);
    expect(asked[0].init.headers).toEqual({ Authorization: "Bearer secret" });
    expect(Socket.made[0].url).toBe("ws://127.0.0.1:9/api/preview-stream/ws?threadId=thread&tabId=tab&maxWidth=640&maxHeight=400&wsTicket=t1");
    Socket.made[0].open();
    // A ticket opens one socket: the client's own second try is refused, and a new ticket follows.
    Socket.made[0].drop();
    await vi.advanceTimersByTimeAsync(600);
    Socket.made[1].drop();
    await vi.advanceTimersByTimeAsync(2000);
    expect(Socket.made[2].url).toContain("wsTicket=t2");
    picture.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(Socket.made).toHaveLength(3);
  });

  it("asks for another size on a new socket where the open one cannot take it", async () => {
    const picture = openPicture(target, events, door);
    await vi.advanceTimersByTimeAsync(0);
    Socket.made[0].open();
    picture.setFrameCap(1280, 800);
    await vi.advanceTimersByTimeAsync(0);
    expect(Socket.made[1].url).toContain("maxWidth=1280&maxHeight=800");
    picture.stop();
  });

  it("gives up after several refusals", async () => {
    events.onFailed.mockClear();
    openPicture(target, events, { ...door, at: async () => Promise.reject(new Error("no engine")) });
    await vi.advanceTimersByTimeAsync(600_000);
    expect(events.onFailed).toHaveBeenCalledTimes(1);
  });

  it("sends and fetches files with the token", async () => {
    await uploadFiles({ uploadUrl: "http://127.0.0.1:9/api/preview-stream/upload?chooser=c&wsTicket=spent" }, [new Blob(["x"])], door);
    await downloadFile({ url: "http://127.0.0.1:9/api/preview-stream/download?id=d1&wsTicket=spent" }, door);
    expect(asked.map((one) => [one.url, one.init.method, one.init.headers])).toEqual([
      ["http://127.0.0.1:9/api/preview-stream/upload?chooser=c", "POST", { Authorization: "Bearer secret" }],
      ["http://127.0.0.1:9/api/preview-stream/download?id=d1", undefined, { Authorization: "Bearer secret" }],
    ]);
  });
});
