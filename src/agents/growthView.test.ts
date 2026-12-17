import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { canvasStore, EMPTY_VIEW } from "@/canvas/canvasStore";
import { createGroupFrame, withArrangedLayout, type Rect } from "@/canvas/groups";
import { createNodeElement } from "@/canvas/nodeElement";
import { linkFor, withNoteLink } from "@/nodes/note/link";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { withMemberJoined, withMemberLeft } from "./groups";
import { withDeciderHomed } from "@/autonomy/deciderHome";
import { cellAt, GROUP_GAP, groupGrid, overlap, PADDING, PADDING_TOP } from "./groupLayout";
import { withFramesHolding } from "./groupRoom";
import { placeBeside } from "./placeBeside";
import { withFamilyGroup } from "./spawnGroup";
import { spawnLayoutOf } from "./spawnTree";
import { placeTerminal } from "./terminals";

vi.mock("@/ipc/db", () => ({ getSetting: vi.fn(), setSetting: vi.fn().mockResolvedValue(undefined), saveNode: vi.fn().mockResolvedValue(undefined), saveScene: vi.fn().mockResolvedValue(undefined), loadWorkspace: vi.fn() }));
vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { NEVER: "never", IMMEDIATELY: "immediately" },
  newElementWith: (e: object, patch: object) => ({ ...e, ...patch }),
}));

/**
 * A group that grows out of view never moves what the user is looking at (the user's report, 2026-12-17: "Groups can't
 * overlap; the ones not in view need to be adjusted"): the one out of view goes elsewhere (./arrange.ts `makeRoom`).
 */

const FOUR = groupGrid(4);
const ONE = { width: groupGrid(1).width, height: groupGrid(1).height };
const terminal = (id: string, x: number, y: number, frameId: string | null = null) =>
  ({ ...(createNodeElement("terminal", { x: 0, y: 0 }) as unknown as ExcalidrawElement), id, x, y, frameId }) as ExcalidrawElement;
const output = (id: string) => ({ ...(createNodeElement("output", { x: 0, y: 0 }) as unknown as ExcalidrawElement), id }) as ExcalidrawElement;
const frame = (id: string, rect: Rect) => ({ ...(createGroupFrame(rect, id, { role: "general", pantheon: "norse" }) as unknown as ExcalidrawElement), id }) as ExcalidrawElement;
const get = (elements: readonly ExcalidrawElement[], id: string) => elements.find((e) => e.id === id && !e.isDeleted)!;
const pos = (elements: readonly ExcalidrawElement[], id: string) => ({ x: get(elements, id).x, y: get(elements, id).y });
const within = (a: Rect, b: Rect) => a.x >= b.x && a.y >= b.y && a.x + a.width <= b.x + b.width && a.y + a.height <= b.y + b.height;
const groupsOf = (elements: readonly ExcalidrawElement[]) => elements.filter((e) => !e.isDeleted && e.type === "frame");
function expectApart(elements: readonly ExcalidrawElement[]) {
  const groups = groupsOf(elements);
  groups.forEach((a, i) => groups.slice(i + 1).forEach((b) => expect(overlap(a, b), `${a.id} / ${b.id}`).toBe(0)));
}

function records(spawned: Record<string, string | null>, extra: Record<string, Partial<TerminalPayload>> = {}) {
  nodesStore.setState({
    nodes: Object.fromEntries(
      Object.entries(spawned).map(([id, parent]) => [
        id,
        { workspaceId: "w", kind: "terminal" as const, payload: { title: "", name: id, agent: "claude", cwd: "/", shell: "default", command: "", ...(parent ? { spawnedBy: parent } : {}), ...extra[id] } as TerminalPayload },
      ]),
    ),
  });
}

/** The canvas of workspace w on screen, showing `box` of its scene. */
function show(box: Rect, activeId = "w") {
  workspacesStore.setState({ activeId });
  canvasStore.setState({ api: {} as never, view: { ...EMPTY_VIEW, scrollX: -box.x, scrollY: -box.y, width: box.width, height: box.height } });
}

/** Group a, a full column of four at the origin, and group b a group's gap right of it. */
function sideBySide() {
  const a = frame("a", { x: 0, y: 0, width: FOUR.width, height: FOUR.height });
  const members = [0, 1, 2, 3].map((row) => terminal(`a${row}`, cellAt(a, 0, row).x, cellAt(a, 0, row).y, "a"));
  const bx = FOUR.width + GROUP_GAP;
  return [...members, a, terminal("b0", bx + PADDING, PADDING_TOP, "b"), frame("b", { x: bx, y: 0, ...ONE })];
}
const ON_B: Rect = { x: FOUR.width + GROUP_GAP, y: 0, width: 700, height: 500 };
const ON_BOTH: Rect = { x: 0, y: 0, width: 3000, height: 3000 };

beforeEach(() => records({ a0: null, a1: null, a2: null, a3: null, b0: null, new: null }));
afterEach(() => {
  canvasStore.setState({ api: null, view: EMPTY_VIEW });
  workspacesStore.setState({ activeId: null });
  nodesStore.setState({ nodes: {} });
});

describe("a group growing out of view, beside the one in view", () => {
  it("moves itself, whole, with the agent it took in: the group in view stays", () => {
    show(ON_B);
    const scene = sideBySide();
    const out = placeTerminal(scene, terminal("new", 0, 0), "a");
    expect(get(out, "b")).toBe(get(scene, "b"));
    expect(get(out, "b0")).toBe(get(scene, "b0"));
    expectApart(out);
    expect(get(out, "a").width).toBeGreaterThan(FOUR.width);
    for (const id of ["a0", "a1", "a2", "a3", "new"]) expect(within(get(out, id), get(out, "a")), id).toBe(true);
    expect({ x: get(out, "a0").x - get(out, "a").x, y: get(out, "a0").y - get(out, "a").y }).toEqual({ x: PADDING, y: PADDING_TOP });
  });

  it("with both in view, pushes the other right, as before; so on a canvas not shown, or another one on screen", () => {
    const scene = sideBySide();
    const pushed = () => {
      const out = placeTerminal(scene, terminal("new", 0, 0), "a");
      expect(pos(out, "a")).toEqual({ x: 0, y: 0 });
      expect(get(out, "b").x).toBe(get(out, "a").x + get(out, "a").width + GROUP_GAP);
      expect(get(out, "b").y).toBe(0);
      expectApart(out);
    };
    show(ON_BOTH);
    pushed();
    show(ON_B, "another");
    pushed();
    canvasStore.setState({ api: null });
    pushed();
  });

  it("goes past a group out of view that stands in its way, which moves on, never onto the one in view", () => {
    show(ON_B);
    // c left of a, where a goes: out of view too.
    const c = [terminal("c0", -ONE.width - GROUP_GAP + PADDING, PADDING_TOP, "c"), frame("c", { x: -ONE.width - GROUP_GAP, y: 0, ...ONE })];
    const scene = [...c, ...sideBySide()];
    const out = placeTerminal(scene, terminal("new", 0, 0), "a");
    expect(get(out, "b")).toBe(get(scene, "b"));
    expectApart(out);
  });

  it("is not pushed onto the one in view by a chain: a group out of view between them goes elsewhere", () => {
    const scene = sideBySide();
    const cx = get(scene, "b").x + ONE.width + GROUP_GAP;
    const all = [...scene, terminal("c0", cx + PADDING, PADDING_TOP, "c"), frame("c", { x: cx, y: 0, ...ONE })];
    show({ x: cx + 20, y: 0, width: 600, height: 500 });
    const out = placeTerminal(all, terminal("new", 0, 0), "a");
    expect(get(out, "c")).toBe(get(all, "c"));
    expectApart(out);
  });

  it("an output placed beside its agent, a frame grown by a note above its top edge, the Decider coming in: the one in view stays", () => {
    show(ON_B);
    const scene = sideBySide();
    nodesStore.setState((s) => ({ nodes: { ...s.nodes, o: { workspaceId: "w", kind: "output", payload: { title: "", source: "a0", ui: "", updatedAt: 0 } } } }));
    const shown = placeBeside(scene, output("o"), "a0");
    expect(get(shown, "b")).toBe(get(scene, "b"));
    expect(within(get(shown, "o"), get(shown, "a"))).toBe(true);
    expectApart(shown);

    // Up and right at once: the frame's two steps, the second from where the first left it.
    const raw = { ...(createNodeElement("note", { x: 0, y: 0 }) as unknown as ExcalidrawElement), id: "n", x: FOUR.width + 60, y: -60 } as ExcalidrawElement;
    const note = { ...raw, customData: withNoteLink(raw.customData, linkFor("a0", raw, get(scene, "a0"))) } as ExcalidrawElement;
    const held = withFramesHolding([...scene, note])!;
    expect(get(held, "b")).toBe(get(scene, "b"));
    expectApart(held);
    expect(within(get(held, "n"), get(held, "a"))).toBe(true);
    for (const id of ["a0", "a1", "a2", "a3"]) expect(within(get(held, id), get(held, "a")), id).toBe(true);

    records({ a0: null, a1: null, a2: null, a3: null, b0: null, decider: null }, { a0: { autonomous: true }, decider: { decider: true } });
    const loose = [...scene, terminal("decider", 0, 9000)];
    const homed = withDeciderHomed(loose, nodesStore.getState().nodes, "decider", { missionGroups: new Set() }, { joined: withMemberJoined, left: withMemberLeft });
    expect(get(homed, "decider").frameId).toBe("a");
    expect(within(get(homed, "decider"), get(homed, "a"))).toBe(true);
    expect(get(homed, "b")).toBe(get(scene, "b"));
    expectApart(homed);
  });

  it("a group in a layout of its own, grown by its spawn reflow, moves itself too", () => {
    records({ a0: null, a1: "a0", b0: null });
    const a = { ...frame("a", { x: 0, y: 0, ...ONE }), customData: withArrangedLayout(frame("a", { x: 0, y: 0, ...ONE }).customData, "row", ["a0"]) } as ExcalidrawElement;
    const bx = ONE.width + GROUP_GAP;
    // The sub-agent just opened, in the group, not laid out yet.
    const scene = [terminal("a0", PADDING, PADDING_TOP, "a"), terminal("a1", PADDING + 5, PADDING_TOP + 5, "a"), a, terminal("b0", bx + PADDING, PADDING_TOP, "b"), frame("b", { x: bx, y: 0, ...ONE })];
    show({ x: bx, y: 0, width: 700, height: 500 });
    const out = spawnLayoutOf(scene, "a1")!;
    expect(get(out, "a").width).toBeGreaterThan(ONE.width);
    expect(pos(out, "b")).toEqual({ x: bx, y: 0 });
    expectApart(out);
  });

  it("a family's new group goes elsewhere, and is made all the same", () => {
    records({ p: null, b0: null });
    const scene = [terminal("p", 0, 0), terminal("b0", 900 + PADDING, PADDING_TOP, "b"), frame("b", { x: 900, y: 0, ...ONE })];
    show({ x: 900, y: 0, width: 700, height: 500 });
    const made = withFamilyGroup(scene, "p", () => null, { label: () => "Family", pantheon: "norse", isManager: () => false, fullRect: (e: Rect) => ({ x: e.x, y: e.y, width: e.width, height: e.height }) } as never);
    expect(made).not.toBeNull();
    expect(pos(made!.elements, "b")).toEqual({ x: 900, y: 0 });
    expect(within(get(made!.elements, "p"), get(made!.elements, made!.frameId))).toBe(true);
    expectApart(made!.elements);
  });
});

it("holds on many canvases: what stood in view never moves for a group out of view, and no two groups end on each other", { timeout: 30_000 }, () => {
  let seed = 7;
  const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  let pushes = 0;
  for (let run = 0; run < 150; run++) {
    const scene: ExcalidrawElement[] = [];
    const spawned: Record<string, null> = { new: null };
    for (let i = 0; i < 9; i++) {
      const n = 1 + Math.floor(random() * 4);
      const size = groupGrid(n);
      const rect = { x: (i % 3) * 900 + random() * 60, y: Math.floor(i / 3) * 2300 + random() * 60, width: size.width, height: size.height };
      for (let r = 0; r < n; r++) {
        spawned[`g${i}-${r}`] = null;
        scene.push(terminal(`g${i}-${r}`, cellAt(rect, 0, r).x, cellAt(rect, 0, r).y, `g${i}`));
      }
      scene.push(frame(`g${i}`, rect));
    }
    records(spawned);
    const view = { x: random() * 2000, y: random() * 5000, width: 700, height: 500 };
    show(view);
    const seen = groupsOf(scene).filter((g) => overlap(g, view) > 0).map((g) => g.id);
    // The one hard left of a group in view, out of view itself, when there is one: its new column goes over that one.
    const beside = seen.map((id) => Number(id.slice(1))).find((i) => i % 3 > 0 && !seen.includes(`g${i - 1}`));
    const grower = beside !== undefined ? `g${beside - 1}` : groupsOf(scene).find((g) => !seen.includes(g.id))!.id;
    // Fill its column, so the next one opens a new column over its neighbour.
    let out: ExcalidrawElement[] = scene;
    for (let k = 0; k < 4; k++) {
      nodesStore.setState((s) => ({ nodes: { ...s.nodes, [`x${k}`]: { workspaceId: "w", kind: "terminal", payload: { title: "", name: "x" } as TerminalPayload } } }));
      const stood = out;
      const inView = groupsOf(stood).filter((g) => overlap(g, view) > 0).map((g) => g.id);
      if (inView.includes(grower)) break;
      out = placeTerminal(stood, terminal(`x${k}`, 0, 0), grower);
      for (const id of inView) expect(pos(out, id), `run ${run} ${id}`).toEqual(pos(stood, id));
      if (pos(out, grower).x !== pos(stood, grower).x || pos(out, grower).y !== pos(stood, grower).y) pushes++;
      expectApart(out);
    }
  }
  // The scenes do reach the rule.
  expect(pushes).toBeGreaterThan(40);
});
