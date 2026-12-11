// @vitest-environment happy-dom
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { mockIPC } from "@tauri-apps/api/mocks";
import { canvasStore } from "@/canvas/canvasStore";
import { createGroupFrame, type Rect } from "@/canvas/groups";
import { createNodeElement, type NodeKind } from "@/canvas/nodeElement";
import type { Mission } from "@/mission/mission";
import { setFleetClosed } from "@/mission/store";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { boardLinkable, linkAgentToBoard, missionRunsBoard, wiredBoardsOf } from "./boardLinks";
import { frameAround, overlap } from "./groupLayout";
import { tellBoardLinked } from "./linkNotices";
import { boardLinksOf, isWire, orphanWires } from "./wires";

// The line the agent is told (./linkNotices.ts): its own tests cover its words and who hears one.
vi.mock("./linkNotices", async (importOriginal) => ({ ...(await importOriginal<typeof import("./linkNotices")>()), tellBoardLinked: vi.fn() }));

vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { IMMEDIATELY: "immediately" },
  newElementWith: (e: object, patch: object) => ({ ...e, ...patch }),
}));

const element = (kind: NodeKind, id: string, x: number) => ({ ...createNodeElement(kind, { x, y: 0 }), id }) as unknown as ExcalidrawElement;
let scene: readonly ExcalidrawElement[] = [];
const updateScene = vi.fn(({ elements }: { elements: readonly ExcalidrawElement[] }) => void (scene = elements));
const wires = () => scene.filter((e) => !e.isDeleted && isWire(e));

const terminal = (id: string, agent: "claude" | "codex" | "shell", extra: Record<string, unknown> = {}) =>
  nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload: { title: "", name: id, agent, cwd: "C:/code", shell: "default", command: "", ...extra } });
const board = (id: string) =>
  nodesStore.getState().create(id, { workspaceId: "w1", kind: "kanban", payload: { columns: [{ id: "todo", title: "To do", cardIds: ["c1"] }], cards: { c1: { id: "c1", title: "Docs", notes: "", priority: "none" } } } });
const mission = (state: Mission["state"], boardId: string): Mission => ({ state, maxAgents: 1, members: [], board: boardId });

beforeAll(async () => {
  mockIPC(() => undefined);
  workspacesStore.setState({ activeId: "w1" });
  canvasStore.setState({ api: { getSceneElementsIncludingDeleted: () => scene, updateScene } as never });
  await terminal("batman", "claude");
  await terminal("cyborg", "codex");
  await terminal("sh", "shell");
  await terminal("boss", "claude", { role: "manager", fleet: "chef" });
  await nodesStore.getState().create("chef", { workspaceId: "w1", kind: "fleet", payload: { name: "Chef" } });
  await board("b1");
  await board("b2");
});
beforeEach(() => {
  scene = [element("terminal", "batman", 0), element("terminal", "cyborg", 1200), element("terminal", "sh", 2400), element("terminal", "boss", 3600), element("fleet", "chef", 4800), element("kanban", "b1", 6000), element("kanban", "b2", 8000)];
  updateScene.mockClear();
});

it("wires an agent, or a Fleet, to a board in one undo step, then reads the link from the agent's end", () => {
  linkAgentToBoard("batman", "b1");
  expect(updateScene).toHaveBeenCalledTimes(1);
  expect(updateScene.mock.calls[0][0]).toMatchObject({ captureUpdate: "immediately" });
  expect(wires()).toHaveLength(1);
  expect(wiredBoardsOf("batman")?.map((b) => b.nodeId)).toEqual(["b1"]);
  expect(wiredBoardsOf("batman")?.[0].board.cards.c1.title).toBe("Docs");
  expect(wiredBoardsOf("cyborg")).toEqual([]);
  linkAgentToBoard("chef", "b2");
  expect(wiredBoardsOf("chef")?.map((b) => b.nodeId)).toEqual(["b2"]);
});

it("tells the agent, or the Fleet, of the board once wired, and nobody of a wire already there", () => {
  vi.mocked(tellBoardLinked).mockClear();
  const outcome = linkAgentToBoard("batman", "b1");
  expect(tellBoardLinked).toHaveBeenCalledWith("batman", "b1", outcome, scene);
  linkAgentToBoard("chef", "b2");
  expect(tellBoardLinked).toHaveBeenLastCalledWith("chef", "b2", { kind: "linked" }, scene);
  linkAgentToBoard("batman", "b1");
  expect(tellBoardLinked).toHaveBeenCalledTimes(2);
});

it("writes nothing for a pair already linked", () => {
  linkAgentToBoard("batman", "b1");
  linkAgentToBoard("batman", "b1");
  expect(updateScene).toHaveBeenCalledTimes(1);
  expect(wires()).toHaveLength(1);
});

it("never links a plain shell, a mission's Manager, or two nodes that are no agent and board", () => {
  linkAgentToBoard("sh", "b1");
  linkAgentToBoard("boss", "b1");
  linkAgentToBoard("batman", "cyborg");
  linkAgentToBoard("b1", "b2");
  linkAgentToBoard("batman", "missing");
  expect(updateScene).not.toHaveBeenCalled();
  expect(boardLinkable("sh")).toBe(false);
  expect(boardLinkable("boss")).toBe(false);
  expect(boardLinkable("b1")).toBe(false);
  expect(boardLinkable("batman")).toBe(true);
  expect(boardLinkable("chef")).toBe(true);
});

it("links two ways round: from the board's menu, the agent clicked is wired to it", () => {
  // `LinkMode` from a board calls it with the agent first, whichever end it started at.
  linkAgentToBoard("cyborg", "b2");
  expect(boardLinksOf(scene, "cyborg")).toEqual(["b2"]);
});

it("loses the link with the wire or the board", () => {
  linkAgentToBoard("batman", "b1");
  scene = scene.map((e) => (isWire(e) ? ({ ...e, isDeleted: true } as ExcalidrawElement) : e));
  expect(wiredBoardsOf("batman")).toEqual([]);
  linkAgentToBoard("batman", "b1");
  expect(wiredBoardsOf("batman")?.map((b) => b.nodeId)).toEqual(["b1"]);
  scene = scene.map((e) => (e.id === "b1" ? ({ ...e, isDeleted: true } as ExcalidrawElement) : e));
  expect(wiredBoardsOf("batman")).toEqual([]);
});

it("does not know the boards of a canvas it never read", () => {
  canvasStore.setState({ api: null });
  try {
    expect(wiredBoardsOf("batman")).toBeNull();
  } finally {
    canvasStore.setState({ api: { getSceneElementsIncludingDeleted: () => scene, updateScene } as never });
  }
});

it("says a board is a mission's while its mission is under way, and only then", () => {
  expect(missionRunsBoard("b1")).toBe(false);
  for (const state of ["lancement", "en_cours"] as const) {
    nodesStore.getState().update("chef", { mission: mission(state, "b1") });
    expect(missionRunsBoard("b1"), state).toBe(true);
    expect(missionRunsBoard("b2"), state).toBe(false);
  }
  for (const state of ["redaction", "plan", "terminee"] as const) {
    nodesStore.getState().update("chef", { mission: mission(state, "b1") });
    expect(missionRunsBoard("b1"), state).toBe(false);
  }
  nodesStore.getState().update("chef", { mission: undefined });
});

it("frees the board of a Fleet deleted from the canvas, its mission kept for an undo; the undo locks it again", () => {
  nodesStore.getState().update("chef", { mission: mission("en_cours", "b1") });
  setFleetClosed("chef", true);
  try {
    expect(missionRunsBoard("b1")).toBe(false);
    setFleetClosed("chef", false);
    expect(missionRunsBoard("b1")).toBe(true);
  } finally {
    setFleetClosed("chef", false);
    nodesStore.getState().update("chef", { mission: undefined });
  }
});

describe("groups the agent and the board, as two linked agents", () => {
  const live = (id: string) => scene.find((e) => e.id === id && !e.isDeleted)!;
  const frames = () => scene.filter((e) => !e.isDeleted && e.type === "frame");
  const rect = ({ x, y, width, height }: Rect): Rect => ({ x, y, width, height });
  const holds = (frame: Rect, e: Rect) => e.x >= frame.x && e.y >= frame.y && e.x + e.width <= frame.x + frame.width && e.y + e.height <= frame.y + frame.height;
  /** `ids` in a group of their own, its frame fitted around them, as Group makes it. */
  function group(name: string, ...ids: string[]): string {
    const frame = createGroupFrame(frameAround(scene.filter((e) => ids.includes(e.id)).map(rect)), name, { role: "general", pantheon: "dc" });
    scene = [...scene.map((e) => (ids.includes(e.id) ? ({ ...e, frameId: frame.id } as ExcalidrawElement) : e)), frame];
    return frame.id;
  }

  it("wraps an agent and a board side by side in a new group where they stand, with the wire, in one undo step", () => {
    scene = [element("terminal", "batman", 0), element("kanban", "b1", 800)];
    const before = [rect(live("batman")), rect(live("b1"))];
    expect(linkAgentToBoard("batman", "b1")).toMatchObject({ kind: "grouped" });
    expect(updateScene).toHaveBeenCalledTimes(1);
    const [frame] = frames();
    expect(live("batman").frameId).toBe(frame.id);
    expect(live("b1").frameId).toBe(frame.id);
    expect([rect(live("batman")), rect(live("b1"))]).toEqual(before);
    expect(wires()).toHaveLength(1);
  });

  it("puts the board beside the agent, in a group around the agent, when others stand between them", () => {
    expect(linkAgentToBoard("batman", "b1")).toMatchObject({ kind: "grouped" });
    const [frame] = frames();
    expect(live("batman").frameId).toBe(frame.id);
    expect(live("b1").frameId).toBe(frame.id);
    expect(holds(frame, live("b1"))).toBe(true);
    expect(live("b1").x).toBeGreaterThan(live("batman").x + live("batman").width);
    expect(overlap(rect(live("b1")), rect(live("batman")))).toBe(0);
    expect(overlap(rect(live("cyborg")), rect(frame))).toBe(0);
    expect(orphanWires(scene)).toEqual([]);
  });

  it("takes the board into the agent's group, beside it", () => {
    const frameId = group("Justice League", "batman");
    expect(linkAgentToBoard("batman", "b1")).toEqual({ kind: "grouped", groupId: frameId });
    expect(frames()).toHaveLength(1);
    expect(live("b1").frameId).toBe(frameId);
    expect(holds(live(frameId), live("b1"))).toBe(true);
  });

  it("takes the agent into the board's group, from the board's menu too", () => {
    const frameId = group("War room", "b2");
    expect(linkAgentToBoard("cyborg", "b2")).toEqual({ kind: "grouped", groupId: frameId });
    expect(live("cyborg").frameId).toBe(frameId);
    expect(holds(live(frameId), live("cyborg"))).toBe(true);
    expect(overlap(rect(live("cyborg")), rect(live("b2")))).toBe(0);
  });

  it("never merges two groups, nor takes a mission's board from beside its Fleet: linked, and says why", () => {
    group("Justice League", "batman");
    group("War room", "b1");
    expect(linkAgentToBoard("batman", "b1")).toEqual({ kind: "notGrouped", reason: "otherGroups", groups: ["Justice League", "War room"] });
    expect(boardLinksOf(scene, "batman")).toEqual(["b1"]);
    nodesStore.getState().update("chef", { mission: mission("terminee", "b2") });
    try {
      expect(linkAgentToBoard("cyborg", "b2")).toEqual({ kind: "notGrouped", reason: "missionBoard", board: "b2" });
      expect(live("b2").frameId).toBeNull();
      expect(boardLinksOf(scene, "cyborg")).toEqual(["b2"]);
    } finally {
      nodesStore.getState().update("chef", { mission: undefined });
    }
  });

  it("never puts a Fleet in a group with its board", () => {
    expect(linkAgentToBoard("chef", "b2")).toEqual({ kind: "linked" });
    expect(frames()).toEqual([]);
    expect(boardLinksOf(scene, "chef")).toEqual(["b2"]);
  });

  it("does nothing more for an agent and a board of one group", () => {
    const frameId = group("Justice League", "batman", "b1");
    expect(linkAgentToBoard("batman", "b1")).toEqual({ kind: "linked" });
    expect(live("b1").frameId).toBe(frameId);
  });
});
