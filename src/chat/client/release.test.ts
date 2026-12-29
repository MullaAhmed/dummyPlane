// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { connectClient } from "./bridge";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" } }));

const PAGE = "http://dp-0123456789abcdef.localhost:5555/env/thread";
const ORIGIN = new URL(PAGE).origin;

/** A frame 1,000 px wide that stands 12 px from the window's left and 48 from its top; its window records what the app posts. */
function frame() {
  const posted: unknown[] = [];
  const contentWindow = { postMessage: (message: unknown) => posted.push(message) };
  const iframe = { contentWindow, getBoundingClientRect: () => ({ left: 12, top: 48, width: 1000, height: 800 }) } as unknown as HTMLIFrameElement;
  return { iframe, posted };
}
const fromPage = (iframe: HTMLIFrameElement, data: object) => window.dispatchEvent(new MessageEvent("message", { source: iframe.contentWindow as Window, origin: ORIGIN, data: { dpClient: true, ...data } }));
const upOver = (x: number, y: number) => window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: x, clientY: y }));
const released = (posted: unknown[]) => posted.filter((message) => (message as { dp?: string }).dp === "release");

let off = () => {};
afterEach(() => off());

it("hands a release over the app to the page whose press it ends, in the page's own coordinates", () => {
  const { iframe, posted } = frame();
  off = connectClient(iframe, PAGE, "env");
  fromPage(iframe, { ready: true });
  // A press began in the page (a handle of its sidebar) and the pointer was let go over the 12 px beside the frame.
  fromPage(iframe, { pressed: true });
  upOver(4, 300);
  expect(released(posted)).toEqual([{ dp: "release", x: -8, y: 252 }]);
  // One release for one press.
  upOver(4, 300);
  expect(released(posted)).toHaveLength(1);
});

it("tells the page nothing when no press of the page is on, or when the page ended it itself", () => {
  const { iframe, posted } = frame();
  off = connectClient(iframe, PAGE, "env");
  fromPage(iframe, { ready: true });
  upOver(4, 300);
  fromPage(iframe, { pressed: true });
  fromPage(iframe, { pressed: false });
  upOver(4, 300);
  expect(released(posted)).toEqual([]);
});

it("hears the press only from its own page", () => {
  const { iframe, posted } = frame();
  off = connectClient(iframe, PAGE, "env");
  fromPage(iframe, { ready: true });
  window.dispatchEvent(new MessageEvent("message", { source: window, origin: ORIGIN, data: { dpClient: true, pressed: true } }));
  upOver(4, 300);
  expect(released(posted)).toEqual([]);
});

it("stops listening when it is unhooked", () => {
  const { iframe, posted } = frame();
  off = connectClient(iframe, PAGE, "env");
  fromPage(iframe, { ready: true });
  fromPage(iframe, { pressed: true });
  off();
  upOver(4, 300);
  expect(released(posted)).toEqual([]);
});

it("keeps the width the page says it saved for one of the page's columns, and no other", async () => {
  const { splitStore } = await import("@/lib/split");
  splitStore.setState({ sizes: {}, dragging: null });
  const { iframe } = frame();
  off = connectClient(iframe, PAGE, "env");
  fromPage(iframe, { ready: true });
  fromPage(iframe, { layout: { key: "chat_thread_sidebar_width", width: 412 } });
  // Not a column of the page's, not a width, out of range: nothing is kept for them.
  fromPage(iframe, { layout: { key: "t3code:settings", width: 300 } });
  fromPage(iframe, { layout: { key: "t3code:preview-panel-width", width: "wide" } });
  fromPage(iframe, { layout: { key: "t3code:diff-file-tree-width", width: 99999 } });
  expect(splitStore.getState().sizes).toEqual({ "t3:chat_thread_sidebar_width": 412 });
  // From another window, nothing.
  window.dispatchEvent(new MessageEvent("message", { source: window, origin: ORIGIN, data: { dpClient: true, layout: { key: "t3code.fileExplorerWidth", width: 300 } } }));
  expect(Object.keys(splitStore.getState().sizes)).toEqual(["t3:chat_thread_sidebar_width"]);
  splitStore.setState({ sizes: {}, dragging: null });
});

it("opens the next page with the widths kept for the page's columns, in its address, and with none when none is kept", async () => {
  const { splitStore } = await import("@/lib/split");
  const { pageOf } = await import("./ChatClientWorkspace");
  const { layoutOf } = await import("./layout");
  splitStore.setState({ sizes: {}, dragging: null });
  // No width to carry: the address holds the page's settings alone, dummyPlane's defaults among them.
  const bare = new URL(pageOf("http://dp-1.localhost:5555/?dpk=s", "env", "thread-1"));
  expect(bare.pathname + bare.search).toBe("/env/thread-1?dpk=s");
  expect(layoutOf(bare.hash)).toEqual({});
  splitStore.setState({ sizes: { "t3:chat_thread_sidebar_width": 412, "t3:t3code:preview-panel-width": 600, "chat-dock": 300, "t3:other": 200 }, dragging: null });
  const url = new URL(pageOf("http://dp-1.localhost:5555/?dpk=s", "env", "thread-1"));
  expect(url.pathname).toBe("/env/thread-1");
  expect(url.search).toBe("?dpk=s");
  // Only the page's columns travel to the page: not the app's own sizes.
  expect(layoutOf(url.hash)).toEqual({ chat_thread_sidebar_width: 412, "t3code:preview-panel-width": 600 });
  splitStore.setState({ sizes: {}, dragging: null });
});

it("keeps a thread's right panel width, and only the latest 30 of them", async () => {
  const { splitStore } = await import("@/lib/split");
  splitStore.setState({ sizes: {}, dragging: null });
  const { iframe } = frame();
  off = connectClient(iframe, PAGE, "env");
  fromPage(iframe, { ready: true });
  for (let i = 0; i < 32; i++) fromPage(iframe, { layout: { key: `t3code:preview-panel-width:env:thread-${i}`, width: 500 + i } });
  const names = Object.keys(splitStore.getState().sizes);
  expect(names).toHaveLength(30);
  expect(names[0]).toBe("t3:t3code:preview-panel-width:env:thread-2");
  expect(names.at(-1)).toBe("t3:t3code:preview-panel-width:env:thread-31");
  splitStore.setState({ sizes: {}, dragging: null });
});
