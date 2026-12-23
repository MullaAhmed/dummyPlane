// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { screenRectOf } from "@/agents/placement";
import { themeStore } from "@/app/theme";
import { canvasStore, EMPTY_VIEW } from "../canvasStore";
import { GroupBackdrops } from "./GroupBackdrops";

// Each outline works out its place once per render: the count of their renders.
vi.mock("@/agents/placement", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/agents/placement")>();
  return { ...actual, screenRectOf: vi.fn(actual.screenRectOf) };
});
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const group = { role: "general", pantheon: "greek" };
// A group that holds agents, a group of groups with two groups in it, a folded group and a frame drawn by hand.
const FRAMES = [
  { id: "api", name: "API", x: 0, y: 100, width: 800, height: 500, group, memberIds: ["a", "b"] },
  { id: "nest", name: "Release", x: 0, y: 1000, width: 2000, height: 1000, group, memberIds: [], nest: true },
  { id: "in1", name: "Checkout", x: 24, y: 1024, width: 800, height: 900, group, memberIds: ["c"], nestOf: "nest" },
  { id: "in2", name: "Cart", x: 900, y: 1024, width: 800, height: 900, group, memberIds: ["d"], nestOf: "nest" },
  { id: "folded", name: "Docs", x: 3000, y: 0, width: 400, height: 300, group: { ...group, folded: true }, memberIds: ["e"] },
  { id: "plain", name: "Sketch", x: -900, y: 0, width: 300, height: 200, group: null, memberIds: [] },
];

async function render(view: Partial<typeof EMPTY_VIEW> = {}) {
  canvasStore.setState({ view: { ...EMPTY_VIEW, width: 1000, height: 800, ...view }, frames: FRAMES as never });
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<GroupBackdrops />));
  const shown = () => (canvasStore.getState().frames as unknown as typeof FRAMES).filter((f) => !(f.group as { folded?: boolean } | null)?.folded);
  const backdrop = (id: string) => host.querySelectorAll<HTMLElement>("[data-backdrop]")[shown().findIndex((f) => f.id === id)];
  const marked = () => ["api", "nest", "in1", "in2", "plain"].filter((id) => backdrop(id)?.hasAttribute("data-frost"));
  return { host, root, backdrop, marked };
}

it("marks each group that holds nodes for the frost at its frame's place; a group of groups and a hand-drawn frame keep their outline alone", async () => {
  const { host, root, backdrop, marked } = await render({ zoom: 0.5, scrollX: 100, scrollY: -40 });
  // Under the canvas, out of the pointer's way and out of what is read aloud.
  const layer = host.firstElementChild as HTMLElement;
  expect(layer.getAttribute("aria-hidden")).toBe("true");
  expect(layer.className.split(/\s+/)).toContain("pointer-events-none");
  // One outline per frame on screen (the folded group is its label alone); the mark on the groups of agents only.
  expect(host.querySelectorAll("[data-backdrop]").length).toBe(5);
  expect(marked()).toEqual(["api", "in1", "in2"]);
  expect(host.querySelectorAll("[data-frost]").length).toBe(3);
  // The frame's rect at the zoom, the layer adding the scroll: (0 + 100) × 0.5, (100 - 40) × 0.5; corners of 12 at the zoom.
  const api = backdrop("api");
  const [, x, y] = (api.parentElement!.style.transform.match(/^translate\(([-\d.]+)px, ([-\d.]+)px\)$/) ?? []).map(Number);
  expect({ left: x + parseFloat(api.style.left), top: y + parseFloat(api.style.top), width: parseFloat(api.style.width), height: parseFloat(api.style.height) }).toEqual({
    left: 50,
    top: 30,
    width: 400,
    height: 250,
  });
  expect(api.style.borderRadius).toBe("6px");
  // The role's tint is a class over a variable, never an inline background: index.css's frost rule outweighs it.
  for (const id of ["api", "nest", "in1", "in2", "plain"]) {
    expect(backdrop(id).style.backgroundColor, id).toBe("");
    expect(backdrop(id).className.split(/\s+/), id).toContain("bg-(--dp-role-tint)");
  }
  expect(api.style.getPropertyValue("--dp-role-tint")).toContain("4%");
  expect(backdrop("nest").style.getPropertyValue("--dp-role-tint")).toContain("4%");
  // A frame drawn by hand never had a tint.
  expect(backdrop("plain").style.getPropertyValue("--dp-role-tint")).toBe("");
  await act(async () => root.unmount());
});

it("leaves the palette to index.css: the same marks in every palette, and a pan, a palette or a status draws no outline again", async () => {
  const { root, backdrop, marked } = await render();
  const drawn = () => vi.mocked(screenRectOf).mock.calls.length;
  const once = drawn();
  for (const choice of ["calm", "expressive"] as const) {
    await act(async () => themeStore.setState({ choice }));
    expect(marked(), choice).toEqual(["api", "in1", "in2"]);
  }
  for (let frame = 1; frame <= 30; frame++) {
    await act(async () => canvasStore.setState((s) => ({ view: { ...s.view, scrollX: -frame * 10, scrollY: frame * 4 } })));
  }
  expect(drawn()).toBe(once);
  // A group moved and resized, another closed: the frost follows.
  await act(async () => canvasStore.setState({ frames: [{ ...FRAMES[0], x: 200, width: 600 }, ...FRAMES.slice(1, 3)] as never }));
  expect(marked()).toEqual(["api", "in1"]);
  expect(backdrop("api").style.left).toBe("200px");
  expect(backdrop("api").style.width).toBe("600px");
  // A zoom resizes them.
  await act(async () => canvasStore.setState((s) => ({ view: { ...s.view, zoom: 2 } })));
  expect(backdrop("api").style.width).toBe("1200px");
  expect(backdrop("api").style.borderRadius).toBe("24px");
  await act(async () => root.unmount());
});

it("frosts only the part of a group in sight, and a pan moves that part along the window, not each frame", async () => {
  // A group five times the window's width: its frost was all of it.
  const big = { id: "big", name: "Big", x: -2000, y: -1000, width: 5000, height: 3000, group, memberIds: ["a"] };
  canvasStore.setState({ view: { ...EMPTY_VIEW, width: 1000, height: 800, scrollX: -100, scrollY: -100 }, frames: [big] as never });
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<GroupBackdrops />));
  const outline = host.querySelector<HTMLElement>("[data-backdrop][data-frost]")!;
  const pane = () => outline.querySelector<HTMLElement>("[data-frost-pane]")!;
  const box = () => ({ left: parseFloat(pane().style.left), top: parseFloat(pane().style.top), width: parseFloat(pane().style.width), height: parseFloat(pane().style.height) });
  expect(parseFloat(outline.style.width)).toBe(5000);
  // The window (100..1100, 100..900 of the canvas here) grown by a 96 px step on each side, on that grid, in the outline's pixels.
  const first = box();
  expect(first.width).toBeLessThanOrEqual(1000 + 4 * 96);
  expect(first.height).toBeLessThanOrEqual(800 + 4 * 96);
  // Over the whole window, and past its edges by more than the widest blur spreads (a blur of 20 px, felt some 60 px away).
  const edge = 60;
  const inSight = (b: ReturnType<typeof box>, scrollX: number, scrollY: number) =>
    b.left - 2000 + 1 <= -scrollX - edge && b.left - 2000 + 1 + b.width >= -scrollX + 1000 + edge && b.top - 1000 + 1 <= -scrollY - edge && b.top - 1000 + 1 + b.height >= -scrollY + 800 + edge;
  expect(inSight(first, -100, -100)).toBe(true);
  // A small pan keeps it as it is; a long one moves it, still over the whole window.
  await act(async () => canvasStore.setState((s) => ({ view: { ...s.view, scrollX: -110 } })));
  expect(box()).toEqual(first);
  await act(async () => canvasStore.setState((s) => ({ view: { ...s.view, scrollX: -1500, scrollY: -900 } })));
  expect(box()).not.toEqual(first);
  expect(inSight(box(), -1500, -900)).toBe(true);
  // Out of sight, no frost at all.
  await act(async () => canvasStore.setState((s) => ({ view: { ...s.view, scrollX: -9000 } })));
  expect(outline.querySelector("[data-frost-pane]")).toBeNull();
  await act(async () => root.unmount());
});
