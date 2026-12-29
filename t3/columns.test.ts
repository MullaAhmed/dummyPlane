import { beforeEach, expect, it } from "vitest";
import { layoutHash, T3_FOLDS_KEY, T3_SIDEBAR_KEY } from "../src/chat/client/layout";
import { keepColumns, takeSettings } from "./columns";

/** A page's window as far as `keepColumns` reads it: an address, a history, and a Storage class with two instances. */
class FakeStorage {
  items = new Map<string, string>();
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.items.set(key, String(value));
  }
  get length() {
    return this.items.size;
  }
}

function page(address: string) {
  const url = new URL(address, "http://dp-1.localhost:5555");
  const win = {
    location: { hash: url.hash, pathname: url.pathname, search: url.search },
    history: {
      state: null,
      replaceState(_state: unknown, _title: string, next: string) {
        const to = new URL(next, "http://dp-1.localhost:5555");
        win.location.hash = to.hash;
        win.location.pathname = to.pathname;
        win.location.search = to.search;
      },
    },
    localStorage: new FakeStorage(),
    sessionStorage: new FakeStorage(),
    Storage: FakeStorage,
  };
  return win;
}

let told: Record<string, unknown>[];
beforeEach(() => {
  told = [];
});
const keep = (win: ReturnType<typeof page>) => keepColumns(win as unknown as Window, (message) => told.push(message));

it("writes the widths of the last run into the storage before the page reads it, and takes them out of the address", () => {
  const win = page(`/env/thread?x=1${layoutHash({ chat_thread_sidebar_width: 356, "t3code:preview-panel-width": 600 })}`);
  keep(win);
  expect(win.localStorage.getItem("chat_thread_sidebar_width")).toBe("356");
  expect(win.localStorage.getItem("t3code:preview-panel-width")).toBe("600");
  expect(win.location.hash).toBe("");
  expect(win.location.pathname + win.location.search).toBe("/env/thread?x=1");
  // What seeds the page is not said back to the app as if it were a choice.
  expect(told).toEqual([]);
});

it("carries the folded groups over a start, and tells the app each change", () => {
  const folds = ["active:group-1", "settled:group-2"];
  const win = page(`/env/thread${layoutHash({}, folds)}`);
  keep(win);
  expect(win.localStorage.getItem(T3_FOLDS_KEY)).toBe(JSON.stringify(folds));
  expect(told).toEqual([]);
  win.localStorage.setItem(T3_FOLDS_KEY, JSON.stringify(["active:group-1"]));
  win.localStorage.setItem(T3_FOLDS_KEY, "[]");
  win.sessionStorage.setItem(T3_FOLDS_KEY, JSON.stringify(["elsewhere"]));
  win.localStorage.setItem(T3_FOLDS_KEY, '["<b>"]');
  expect(told).toEqual([{ folds: ["active:group-1"] }, { folds: [] }]);
});

it("keeps the page's sidebar hidden over a start, and tells the app each change", () => {
  const win = page(`/env/thread${layoutHash({}, [], true)}`);
  keep(win);
  expect(win.localStorage.getItem(T3_SIDEBAR_KEY)).toBe("false");
  expect(told).toEqual([]);
  win.localStorage.setItem(T3_SIDEBAR_KEY, "true");
  win.localStorage.setItem(T3_SIDEBAR_KEY, "maybe");
  expect(told).toEqual([{ sidebar: true }]);
  const shown = page(`/env/thread${layoutHash({ chat_thread_sidebar_width: 300 })}`);
  keep(shown);
  expect(shown.localStorage.getItem(T3_SIDEBAR_KEY)).toBeNull();
});

it("carries the page's own settings over a start, and tells the app each it may keep", () => {
  const settings = { "t3code:client-settings:v1": '{"chatWidth":"wide"}', "t3code.renderTable": "true" };
  const win = page(`/env/thread${layoutHash({}, [], false, settings)}`);
  keep(win);
  for (const [key, value] of Object.entries(settings)) expect(win.localStorage.getItem(key)).toBe(value);
  expect(win.location.hash).toBe("");
  expect(told).toEqual([]);
  win.localStorage.setItem("t3code:client-settings:v1", '{"chatWidth":"full","voiceMicrophone":"desk"}');
  win.localStorage.setItem("t3code:composer-drafts:v1", '{"draft":"mine"}');
  expect(told).toEqual([{ setting: { key: "t3code:client-settings:v1", value: '{"chatWidth":"full"}' } }]);
  // The page's own write stays whole.
  expect(win.localStorage.getItem("t3code:client-settings:v1")).toContain("voiceMicrophone");
});

it("seeds nothing it should not: a width of no column of the page's, or no width", () => {
  const win = page(`/env/thread#dp-layout=${encodeURIComponent(JSON.stringify({ "t3code:settings": 300, chat_thread_sidebar_width: "wide" }))}`);
  keep(win);
  expect(win.localStorage.length).toBe(0);
});

it("leaves an address that is not its own alone", () => {
  const win = page("/env/thread#section");
  keep(win);
  expect(win.location.hash).toBe("#section");
});

it("tells the app each width the page saves, after the page's own write, and nothing else the page saves", () => {
  const win = page("/env/thread");
  keep(win);
  win.localStorage.setItem("chat_thread_sidebar_width", "412");
  expect(win.localStorage.getItem("chat_thread_sidebar_width")).toBe("412");
  win.localStorage.setItem("t3code:preview-panel-width", "540");
  win.localStorage.setItem("t3code:settings", '{"theme":"dark"}');
  win.localStorage.setItem("chat_thread_sidebar_width", "not a width");
  win.sessionStorage.setItem("chat_thread_sidebar_width", "300");
  expect(told).toEqual([{ layout: { key: "chat_thread_sidebar_width", width: 412 } }, { layout: { key: "t3code:preview-panel-width", width: 540 } }]);
  // The write itself is the page's: even what is not told is kept.
  expect(win.localStorage.getItem("t3code:settings")).toBe('{"theme":"dark"}');
});

it("takes a setting changed in dummyPlane into the page's storage and tells the page, as another tab's write", () => {
  const win = Object.assign(page("/env/thread"), {
    events: [] as { key: string | null }[],
    StorageEvent: class {
      key: string | null;
      constructor(_type: string, init: { key: string }) {
        this.key = init.key;
      }
    },
    dispatchEvent(event: { key: string | null }) {
      win.events.push(event);
      return true;
    },
  });
  win.localStorage.setItem("t3code:client-settings:v1", JSON.stringify({ chatWidth: "wide", favorites: ["a"] }));
  // The last: a name the app carries none of, and one that is no object at all.
  takeSettings(win as unknown as Window, { wordWrap: false, apiKey: "x" });
  takeSettings(win as unknown as Window, { apiKey: "x" });
  takeSettings(win as unknown as Window, "wordWrap");
  expect(JSON.parse(win.localStorage.getItem("t3code:client-settings:v1")!)).toEqual({ chatWidth: "wide", favorites: ["a"], wordWrap: false });
  expect(win.events.map((event) => event.key)).toEqual(["t3code:client-settings:v1"]);
});
