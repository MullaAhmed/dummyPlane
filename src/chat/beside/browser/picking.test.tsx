// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PickAnswer } from "@/engine/picked";

const host = vi.hoisted(() => ({ picks: [] as { tabId: string; done: (answer: unknown) => void; fail: (error: Error) => void }[], cancelled: [] as string[], attached: [] as unknown[][] }));
vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/ipc/nativeBrowser", () => ({
  nativePick: (tabId: string) => new Promise((done, fail) => host.picks.push({ tabId, done, fail })),
  nativePickCancel: async (tabId: string) => void host.cancelled.push(tabId),
}));
vi.mock("@/engine/chatFiles", () => ({ attachPicked: (...args: unknown[]) => void host.attached.push(args) }));

import { notNowOf, usePicking, type Picking } from "./picking";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const ANSWER: PickAnswer = { pageUrl: "https://a.test/", pageTitle: "A", tag: "button", role: "button", name: "Buy", text: "Buy", selector: "#b", html: "<button>", styles: "", width: 10, height: 10, component: null, file: null, line: null, picture: btoa("png") };

let root: Root;
let box: HTMLDivElement;
let picking: Picking;
const failed: unknown[] = [];
const picked: string[] = [];
function Uses({ tabId }: { tabId: string | null }) {
  picking = usePicking({ nodeId: "n1", tabId, onPicked: (nodeId) => picked.push(nodeId), onFailed: (error) => failed.push(error) });
  return null;
}
const show = (tabId: string | null) => act(async () => root.render(<Uses tabId={tabId} />));
const press = () => act(async () => picking.toggle());

beforeEach(async () => {
  host.picks = [];
  host.cancelled = [];
  host.attached = [];
  failed.length = picked.length = 0;
  box = document.createElement("div");
  root = createRoot(box);
  await show("a");
});
afterEach(() => act(async () => root.unmount()));

describe("picking in a page", () => {
  it("begins at the button alone, and puts what was picked in the chat's field with its picture", async () => {
    expect(host.picks).toHaveLength(0);
    await press();
    expect(picking.tabId).toBe("a");
    await act(async () => host.picks[0]!.done(ANSWER));
    const [nodeId, file, pick] = host.attached[0] as [string, File, { label: string }];
    expect([nodeId, file.type, await file.text(), pick.label]).toEqual(["n1", "image/png", "png", "button “Buy” · A"]);
    expect(picked).toEqual(["n1"]);
    expect(picking.tabId).toBeNull();
    // Several, one after the other.
    await press();
    await act(async () => host.picks[1]!.done(ANSWER));
    expect(host.attached).toHaveLength(2);
  });

  it("ends at the button again and at Escape, and what comes after is not taken", async () => {
    await press();
    await press();
    expect([picking.tabId, host.cancelled]).toEqual([null, ["a"]]);
    await act(async () => host.picks[0]!.done(ANSWER));
    expect(host.attached).toHaveLength(0);
    await press();
    await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true })));
    expect([picking.tabId, host.cancelled]).toEqual([null, ["a", "a"]]);
    // Escape is anyone's again.
    const free = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    window.dispatchEvent(free);
    expect(free.defaultPrevented).toBe(false);
  });

  it("ends when another tab is shown, when the page is out of sight, and with the browser", async () => {
    for (const next of ["b", null]) {
      await show("a");
      await press();
      await show(next);
      expect(picking.tabId).toBeNull();
    }
    await show("a");
    await press();
    await act(async () => root.render(null));
    expect(host.cancelled).toEqual(["a", "a", "a"]);
    await act(async () => host.picks[2]!.done(ANSWER));
    expect(host.attached).toHaveLength(0);
  });

  it("says nothing of a pick the page or the host ended, and tells a refusal by its word", async () => {
    await press();
    await act(async () => host.picks[0]!.done({ cancelled: true }));
    expect([failed.length, host.attached.length]).toEqual([0, 0]);
    await press();
    await act(async () => host.picks[1]!.fail(new Error("agent")));
    expect([failed.map(notNowOf), picking.tabId]).toEqual([["agent"], null]);
    expect(notNowOf(new Error("the page did not answer"))).toBeNull();
  });

  it("begins in no page when none is in sight", async () => {
    await show(null);
    await press();
    expect(host.picks).toHaveLength(0);
  });
});
