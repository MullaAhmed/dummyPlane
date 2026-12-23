// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { splitStore } from "@/lib/split";
import { SplitHandle } from "./SplitHandle";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
/** What the owner measures: its size as given (200 px by default), between 100 and 400. */
const measure = vi.fn(() => ({ size: splitStore.getState().sizes.list ?? 200, min: 100, max: 400 }));

function mount(props: Partial<React.ComponentProps<typeof SplitHandle>> = {}) {
  act(() => root.render(<SplitHandle splitKey="list" axis="x" grow={1} label="Resize the list" measure={measure} {...props} />));
  return host.querySelector<HTMLElement>("[role=separator]")!;
}
const sizeNow = () => splitStore.getState().sizes.list;
const pointer = (on: Element, type: string, x: number, y = 0) =>
  act(() => void on.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: x, clientY: y })));
const key = (on: Element, name: string, extra: KeyboardEventInit = {}) => act(() => void on.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...extra })));

beforeEach(() => {
  localStorage.clear();
  splitStore.setState({ sizes: {}, dragging: null });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.style.cursor = "";
});

it("is a separator the keyboard reaches, with its size and its limits said", () => {
  const handle = mount();
  expect(handle.getAttribute("aria-orientation")).toBe("vertical");
  expect(handle.getAttribute("aria-label")).toBe("Resize the list");
  expect(handle.tabIndex).toBe(0);
  act(() => handle.focus());
  expect(handle.getAttribute("aria-valuenow")).toBe("200");
  expect(handle.getAttribute("aria-valuemin")).toBe("100");
  expect(handle.getAttribute("aria-valuemax")).toBe("400");
});

it("is at least 8 px to grab, with the pointer shape of its axis", () => {
  expect(mount().className).toMatch(/\bw-2\b|\bw-3\b/);
  expect(mount().className).toMatch(/cursor-col-resize/);
  const row = mount({ axis: "y", grow: -1 });
  expect(row.getAttribute("aria-orientation")).toBe("horizontal");
  expect(row.className).toMatch(/\bh-2\b|\bh-3\b/);
  expect(row.className).toMatch(/cursor-row-resize/);
});

it("follows a drag, keeps the pointer with the handle, and keeps the size where it ends", () => {
  const handle = mount();
  const held = new Set<number>();
  handle.setPointerCapture = (id) => void held.add(id);
  handle.hasPointerCapture = (id) => held.has(id);
  handle.releasePointerCapture = (id) => void held.delete(id);
  pointer(handle, "pointerdown", 500);
  expect(held.has(1)).toBe(true);
  expect(splitStore.getState().dragging).toBe("list");
  expect(document.body.style.cursor).toBe("col-resize");
  pointer(handle, "pointermove", 560);
  expect(sizeNow()).toBe(260);
  // Past the most: it stops at it, and comes back as soon as the pointer does.
  pointer(handle, "pointermove", 2000);
  expect(sizeNow()).toBe(400);
  pointer(handle, "pointermove", -2000);
  expect(sizeNow()).toBe(100);
  pointer(handle, "pointermove", 450);
  pointer(handle, "pointerup", 450);
  expect(sizeNow()).toBe(150);
  expect(splitStore.getState().dragging).toBeNull();
  expect(document.body.style.cursor).toBe("");
  expect(JSON.parse(localStorage.getItem("dp.split")!)).toEqual({ list: 150 });
  // Nothing moves after the drag ended.
  pointer(handle, "pointermove", 900);
  expect(sizeNow()).toBe(150);
});

it("ends the drag when the page loses the pointer, with the size it had", () => {
  const handle = mount();
  pointer(handle, "pointerdown", 500);
  pointer(handle, "pointermove", 540);
  pointer(handle, "lostpointercapture", 540);
  expect(splitStore.getState().dragging).toBeNull();
  expect(sizeNow()).toBe(240);
});

it("grows the other way for a handle on a pane's left edge, and by the vertical for a dock", () => {
  const pane = mount({ grow: -1 });
  pointer(pane, "pointerdown", 500);
  pointer(pane, "pointermove", 440);
  pointer(pane, "pointerup", 440);
  expect(sizeNow()).toBe(260);
  splitStore.setState({ sizes: {}, dragging: null });
  const dock = mount({ axis: "y", grow: -1 });
  pointer(dock, "pointerdown", 0, 700);
  pointer(dock, "pointermove", 0, 650);
  pointer(dock, "pointerup", 0, 650);
  expect(sizeNow()).toBe(250);
});

it("moves by the arrows, to the ends by Home and End, and back to its own size by Enter or a double click", () => {
  const handle = mount();
  key(handle, "ArrowRight");
  expect(sizeNow()).toBe(216);
  key(handle, "ArrowRight", { shiftKey: true });
  expect(sizeNow()).toBe(280);
  key(handle, "Home");
  expect(sizeNow()).toBe(100);
  key(handle, "End");
  expect(sizeNow()).toBe(400);
  expect(JSON.parse(localStorage.getItem("dp.split")!)).toEqual({ list: 400 });
  key(handle, "Enter");
  expect(sizeNow()).toBeUndefined();
  key(handle, "ArrowRight");
  act(() => void handle.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
  expect(sizeNow()).toBeUndefined();
  expect(localStorage.getItem("dp.split")).toBe("{}");
});

it("leaves the arrows of a field alone, and ignores any other button than the main one", () => {
  const handle = mount();
  act(() => void handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 2, pointerId: 1, clientX: 10 })));
  expect(splitStore.getState().dragging).toBeNull();
  key(handle, "ArrowRight", { ctrlKey: true });
  expect(sizeNow()).toBeUndefined();
});
