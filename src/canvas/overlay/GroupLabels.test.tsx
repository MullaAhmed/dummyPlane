// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { screenRectOf } from "@/agents/placement";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { uiStore } from "@/store/ui";
import { canvasStore, EMPTY_VIEW } from "../canvasStore";
import { GroupBackdrops } from "./GroupBackdrops";
import { GroupLabels } from "./GroupLabels";

// Each outline and each label works out its place once per render: the count of their renders.
vi.mock("@/agents/placement", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/agents/placement")>();
  return { ...actual, screenRectOf: vi.fn(actual.screenRectOf) };
});

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "i" }, newElementWith: (e: object, patch: object) => ({ ...e, ...patch }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const frame = (folded: boolean) => ({
  id: "g",
  name: "API",
  x: 0,
  y: 100,
  width: 800,
  height: 500,
  group: { role: "general", pantheon: "greek", ...(folded ? { folded } : {}) },
  memberIds: ["a", "b"],
});

it("folds on the label's chevron, keeps the counters, and unfolds with a click", async () => {
  mockIPC(() => undefined);
  let scene: Record<string, unknown>[] = [{ id: "g", type: "frame", customData: { dummyplane: { kind: "group", role: "general", pantheon: "greek" } } }];
  const updateScene = vi.fn(({ elements }: { elements?: typeof scene }) => {
    if (elements) scene = elements;
  });
  canvasStore.setState({
    view: { ...EMPTY_VIEW, width: 1000, height: 800 },
    frames: [frame(false)] as never,
    api: { getSceneElementsIncludingDeleted: () => scene, updateScene } as unknown as ExcalidrawImperativeAPI,
  });
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <>
        <GroupBackdrops />
        <GroupLabels />
      </>,
    ),
  );
  expect(host.querySelectorAll("[data-backdrop]").length).toBe(1);
  // The role as a 2px bar, not a dot (the agent's mark), in a 6px box and 6px of gap: chevron 16 + 6 + 6 = the
  // 28px Excalidraw's frame name is aligned on under the label.
  const label = host.querySelector<HTMLElement>('[aria-label="Fold the group"]')!.parentElement!;
  const bar = label.querySelector<HTMLElement>('[class~="w-0.5"]')!;
  expect(bar.style.backgroundColor).not.toBe("");
  expect(bar.parentElement!.className.split(/\s+/)).toEqual(expect.arrayContaining(["w-1.5", "mr-1.5"]));
  expect(bar.parentElement!.className.split(/\s+/)).not.toContain("w-2");
  expect(label.querySelector(".rounded-full")).toBeNull();
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Fold the group"]')!.click());
  expect((scene[0].customData as { dummyplane: { folded?: boolean } }).dummyplane.folded).toBe(true);
  // Folded: the frame is redrawn from the scene; the label stays, with its counters and the way back.
  await act(async () => canvasStore.setState({ frames: [frame(true)] as never }));
  expect(host.textContent).toContain("API");
  // Two members whose agents the stores do not know: the count says no state it cannot back.
  expect(host.textContent).toContain("API2");
  expect(host.textContent).not.toMatch(/idle|ready|working|waiting/);
  // Both at rest: "ready". One waits and one works: worst first, the waiting part in the wait tone.
  const claude = { workspaceId: "w1", kind: "terminal", payload: { title: "A", name: "A", agent: "claude", cwd: "C:/code", shell: "default", command: "" } };
  nodesStore.setState({ nodes: { a: claude, b: claude } } as never);
  await act(async () => {
    terminalStatusStore.setState({ statuses: { a: { state: "running" }, b: { state: "running" } } } as never);
    agentActivityStore.setState({ activities: { a: { activity: "idle", since: 0 }, b: { activity: "idle", since: 0 } } });
  });
  expect(host.textContent).toContain("API2 · ready");
  await act(async () => agentActivityStore.setState({ activities: { a: { activity: "working", since: 0 }, b: { activity: "waiting", since: 0 } } }));
  expect(host.textContent).toContain("2 · 1 needs you · 1 working");
  expect(host.querySelector(".text-dp-wait")?.textContent).toBe("1 needs you");
  // Mono is for figures: the counts' digits, never the words after them.
  expect([...host.querySelectorAll(".font-mono")].map((e) => e.textContent)).toEqual(["2", "1", "1"]);
  // One that reported a failure waits for the person too, as the Agents panel counts it.
  await act(async () => {
    agentActivityStore.setState({ activities: { a: { activity: "idle", since: 0 }, b: { activity: "idle", since: 0 } } });
    nodesStore.getState().update("a", { lastReport: { status: "failed", summary: "The tests fail", at: 0 } } as never);
  });
  expect(host.textContent).toContain("2 · 1 needs you");
  await act(async () => {
    nodesStore.setState({ nodes: {} });
    terminalStatusStore.setState({ statuses: {} });
    agentActivityStore.setState({ activities: {} });
  });
  expect(host.querySelector('[aria-label="Unfold the group"]')).not.toBeNull();
  expect(host.querySelectorAll("[data-backdrop]").length).toBe(0);
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Unfold the group"]')!.click());
  expect((scene[0].customData as { dummyplane: { folded?: boolean } }).dummyplane.folded).toBeUndefined();
  await act(async () => root.unmount());
});

it("a pan moves the outlines' and the labels' layers and draws none of them again; a zoom, or what a label shows, does", async () => {
  mockIPC(() => undefined);
  canvasStore.setState({ view: { ...EMPTY_VIEW, width: 1000, height: 800, zoom: 0.5, scrollX: 100 }, frames: [frame(false)] as never });
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <>
        <GroupBackdrops />
        <GroupLabels />
      </>,
    ),
  );
  const drawn = () => vi.mocked(screenRectOf).mock.calls.length;
  const once = drawn();
  expect(once).toBe(2);
  for (let frame = 1; frame <= 30; frame++) {
    await act(async () => canvasStore.setState((s) => ({ view: { ...s.view, scrollX: 100 - frame * 10, scrollY: frame * 4 } })));
  }
  // A status of a terminal in no group: the labels' counts as they were.
  await act(async () => terminalStatusStore.setState((s) => ({ statuses: { ...s.statuses, elsewhere: { state: "running" } } } as never)));
  expect(drawn()).toBe(once);
  // Each still where it was drawn before: the layer's scroll, then its place at the zoom. (0 + -200) * 0.5; (100 + 120) * 0.5.
  const backdrop = host.querySelector<HTMLElement>("[data-backdrop]")!;
  const scrolled = (el: HTMLElement) => {
    const [, x, y] = el.parentElement!.style.transform.match(/^translate\(([-\d.]+)px, ([-\d.]+)px\)$/)!.map(Number);
    return { left: x + parseFloat(el.style.left), top: y + parseFloat(el.style.top) };
  };
  expect(scrolled(backdrop)).toEqual({ left: -100, top: 110 });
  const label = host.querySelector<HTMLElement>('[aria-label="Fold the group"]')!.parentElement!;
  // 16 px in from the frame's corner (one pixel back for the border), 24 px tall above its top edge, at any zoom.
  expect(scrolled(label)).toEqual({ left: -100 + 15, top: 110 - 24 });
  // A zoom resizes them: both drawn again.
  await act(async () => canvasStore.setState((s) => ({ view: { ...s.view, zoom: 0.8 } })));
  expect(drawn()).toBe(once + 2);
  // What a label shows: renamed in place, that label alone is drawn again.
  await act(async () => uiStore.getState().setRenamingGroup("g"));
  expect(drawn()).toBe(once + 3);
  expect(host.querySelector('input[aria-label]')).not.toBeNull();
  await act(async () => uiStore.getState().setRenamingGroup(null));
  await act(async () => root.unmount());
});

it("a group inside a group of groups keeps its label under the nest's top edge, clear of the nest's own, and the nest counts its groups' agents (audit 3 F-38)", async () => {
  mockIPC(() => undefined);
  const group = { role: "general", pantheon: "greek" };
  const claude = { workspaceId: "w1", kind: "terminal", payload: { title: "A", name: "A", agent: "claude", cwd: "C:/code", shell: "default", command: "" } };
  nodesStore.setState({ nodes: { a: claude, b: claude, c: claude, d: claude } } as never);
  terminalStatusStore.setState({ statuses: { a: { state: "running" }, b: { state: "running" }, c: { state: "running" }, d: { state: "running" } } } as never);
  agentActivityStore.setState({ activities: { a: { activity: "idle", since: 0 }, b: { activity: "idle", since: 0 }, c: { activity: "idle", since: 0 }, d: { activity: "idle", since: 0 } } });
  // At 30 % the nest's padding (24 px of the world) is 7 px on the screen: a label is 24 px tall whatever the zoom.
  canvasStore.setState({
    view: { ...EMPTY_VIEW, width: 1000, height: 800, zoom: 0.3 },
    frames: [
      { id: "nest", name: "Release", x: 0, y: 1000, width: 2000, height: 1000, group, memberIds: [], nest: true },
      { id: "in1", name: "Checkout", x: 24, y: 1024, width: 800, height: 900, group, memberIds: ["a", "b"], nestOf: "nest" },
      { id: "in2", name: "Cart", x: 900, y: 1024, width: 800, height: 900, group, memberIds: ["c", "d"], nestOf: "nest" },
    ] as never,
  });
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<GroupLabels />));
  const label = (name: string) => [...host.querySelectorAll<HTMLElement>("div.absolute.flex")].find((el) => el.textContent?.startsWith(name))!;
  const top = (name: string) => parseFloat(label(name).style.top);
  // The nest's label stands above its edge (300 - 24 = 276); the inner ones start at the edge, not above it.
  expect(top("Release")).toBe(1000 * 0.3 - 24);
  expect(top("Checkout")).toBeGreaterThanOrEqual(1000 * 0.3);
  expect(top("Cart")).toBe(top("Checkout"));
  // Never over the nest's label: its bottom (276 + 24 = 300) is above the inner labels' top.
  expect(top("Release") + 24).toBeLessThanOrEqual(top("Checkout"));
  // The nest has no agent of its own: it counts its groups', "4 · ready", never "0 · 4 ready".
  expect(label("Release").textContent).toContain("4 · ready");
  expect(label("Release").textContent).not.toContain("0 ·");
  // Zoomed in, the inner frame stands a label's height under the edge already: nothing moves.
  await act(async () => canvasStore.setState((s) => ({ view: { ...s.view, zoom: 1.5 } })));
  expect(top("Checkout")).toBe(1024 * 1.5 - 24);
  await act(async () => root.unmount());
  nodesStore.setState({ nodes: {} });
  terminalStatusStore.setState({ statuses: {} });
  agentActivityStore.setState({ activities: {} });
});

it("counts a family's sub-agents once some are finished, their parent no more than who they are with", async () => {
  mockIPC(() => undefined);
  const agent = (fields: object) => ({ workspaceId: "w1", kind: "terminal", payload: { title: "A", name: "A", agent: "claude", cwd: "C:/code", shell: "default", command: "", ...fields } });
  const done = { spawnedBy: "parent", minimized: true, lastReport: { status: "done", summary: "x" } };
  nodesStore.setState({ nodes: { parent: agent({}), a: agent({ spawnedBy: "parent" }), b: agent({ spawnedBy: "parent" }), c: agent(done), d: agent(done), e: agent(done) } as never });
  const running = Object.fromEntries(["parent", "a", "b", "c", "d", "e"].map((id) => [id, { state: "running" }]));
  terminalStatusStore.setState({ statuses: running as never });
  agentActivityStore.setState({ activities: { parent: { activity: "working", since: 0 }, a: { activity: "working", since: 0 }, b: { activity: "working", since: 0 } } as never });
  canvasStore.setState({ view: { ...EMPTY_VIEW, width: 1000, height: 800 }, frames: [{ ...frame(false), memberIds: ["parent", "a", "b", "c", "d", "e"] }] as never });
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<GroupLabels />));
  expect(host.textContent).toContain("2 working, 3 finished");
  await act(async () => root.unmount());
});
