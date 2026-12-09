// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { revealNode } from "@/canvas/arrive";
import { createGroupFrame, groupInfoOf, withGroupFolded, type Rect } from "@/canvas/groups";
import { createNodeElement } from "@/canvas/nodeElement";
import { NEW_MISSION } from "@/mission/mission";
import { fleetSession } from "@/nodes/terminal/launch";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { groupItemAnchors } from "./attachments";
import { frameAround, GROUP_GAP, NODE_GAP, overlap, ROW_GAP } from "./groupLayout";
import { spawnAgent } from "./spawn";
import { withFamilyGroup } from "./spawnGroup";
import { layoutSpawnTree } from "./spawnLayout";
import { spawnedBy } from "./spawnTree";

vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { IMMEDIATELY: "i", NEVER: "n" },
  newElementWith: (e: { version: number }, patch: object) => ({ ...e, ...patch, version: e.version + 1 }),
}));
vi.mock("@/nodes/terminal/registry", () => ({
  markForAutostart: vi.fn(),
  startUnseen: vi.fn(),
  disposeTerminal: vi.fn(),
  freshText: vi.fn(() => ""),
  quietFor: vi.fn(() => 0),
}));
vi.mock("@/canvas/arrive", () => ({ revealNode: vi.fn(() => true) }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock("@/ipc/pty", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/ipc/pty")>()),
  ptySendText: vi.fn(() => Promise.resolve()),
  ptyWrite: vi.fn(() => Promise.resolve()),
}));
vi.mock("@/mission/ready", () => ({ whenReady: vi.fn(() => Promise.resolve(true)) }));
vi.mock("@/mission/events", () => ({ notify: vi.fn() }));
vi.mock("./naming", () => {
  let n = 0;
  return { nameForNewAgent: vi.fn(() => Promise.resolve(`Odin${++n}`)), pantheonForNewGroup: vi.fn(() => "norse") };
});

/** The workspace's scene, stored (not on screen): addTerminal and the tree's reflow both write it. */
let scene: ExcalidrawElement[] = [];
vi.mock("./sceneAccess", () => ({
  sceneAccess: vi.fn(() => ({ shown: false, elements: () => scene, write: (elements: readonly ExcalidrawElement[]) => (scene = [...elements]) })),
}));
vi.mock("@/canvas/sceneCache", () => ({
  cachedElements: vi.fn(() => scene),
  editStoredScene: vi.fn((_id: string, elements: readonly ExcalidrawElement[]) => (scene = [...elements])),
}));

const terminal = (name: string, extra: Partial<TerminalPayload> = {}): TerminalPayload => ({
  title: name,
  name,
  agent: "claude",
  cwd: "C:/code/wt",
  shell: "pwsh",
  command: "",
  claudeSessionId: `${name}-session`,
  ...extra,
});

const node = (kind: "terminal" | "fleet" | "note" | "output" | "kanban", id: string, x: number, y: number, data: object = {}) => {
  const base = createNodeElement(kind, { x: 0, y: 0 }) as unknown as ExcalidrawElement;
  return { ...base, id, x, y, customData: { ...base.customData, ...data } } as ExcalidrawElement;
};

const rect = (e: Rect): Rect => ({ x: e.x, y: e.y, width: e.width, height: e.height });
const at = (id: string) => scene.find((e) => e.id === id)!;
const options = { label: () => "Batman's sub-agents", pantheon: "norse", isManager: () => false, fullRect: rect, itemAnchor: groupItemAnchors };
/** Whether `inner` lies whole inside `outer`, as Excalidraw clips a frame's child to it. */
const inside = (inner: Rect, outer: Rect) =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
/** An output Batman showed (show_output), at (x, y). */
async function batmanShowed(id: string, x: number, y: number) {
  await nodesStore.getState().create(id, { workspaceId: "w1", kind: "output", payload: { title: id, source: "batman", ui: "root = Stack([])", updatedAt: 1 } });
  scene = [...scene, node("output", id, x, y)];
}

beforeEach(async () => {
  mockIPC(() => undefined);
  vi.mocked(revealNode).mockClear();
  nodesStore.setState({ nodes: {} });
  await nodesStore.getState().create("batman", { workspaceId: "w1", kind: "terminal", payload: terminal("Batman") });
  scene = [node("terminal", "batman", 0, 0)];
});

describe("withFamilyGroup", () => {
  it("frames the parent and the spot its first sub-agent takes right of it, the parent in the frame, the frame last", () => {
    const parent = at("batman");
    const result = withFamilyGroup(scene, "batman", () => null, options)!;
    const frame = result.elements[result.elements.length - 1];
    expect(frame.id).toBe(result.frameId);
    expect(groupInfoOf(frame)).toEqual({ role: "general", pantheon: "norse" });
    const spot = { x: parent.x + parent.width + GROUP_GAP, y: parent.y, width: parent.width, height: parent.height };
    expect(rect(frame)).toEqual(frameAround([rect(parent), spot]));
    expect(result.elements.find((e) => e.id === "batman")!.frameId).toBe(frame.id);
  });

  it("lets its quick note stand where it is, and gives no group to a parent in a frame", () => {
    const note = node("note", "note", 736, 0, { note: { of: "batman", x: "right", dx: 16, y: "top", dy: 0 } });
    expect(withFamilyGroup([...scene, note], "batman", () => null, options)).not.toBeNull();
    const framed = scene.map((e) => ({ ...e, frameId: "plain" }));
    expect(withFamilyGroup(framed, "batman", () => null, options)).toBeNull();
  });
});

describe("a family's group as spawn_agent leaves it", () => {
  it("holds the parent and its sub-agents laid out as their flowchart, the frame fitted to them, after one sub-agent and after two", async () => {
    await spawnAgent("batman", { task: "One" });
    const frames = () => scene.filter((e) => e.type === "frame" && !e.isDeleted);
    expect(frames()).toHaveLength(1);
    const [frame] = frames();
    expect(frame).toMatchObject({ name: "Batman's sub-agents" });
    const batman = at("batman");
    const [first] = scene.filter((e) => spawnedBy(e.id) === "batman");
    expect({ x: first.x, y: first.y }).toEqual({ x: batman.x + batman.width + GROUP_GAP, y: batman.y });
    const members = () => scene.filter((e) => !e.isDeleted && e.frameId === frame.id);
    expect(members().map((e) => e.id).sort()).toEqual(["batman", first.id].sort());
    expect(rect(at(frame.id))).toEqual(frameAround(members().map(rect)));

    await spawnAgent("batman", { task: "Two" });
    expect(frames()).toHaveLength(1);
    const second = scene.find((e) => spawnedBy(e.id) === "batman" && e.id !== first.id)!;
    expect(second.frameId).toBe(frame.id);
    expect({ x: second.x, y: second.y }).toEqual({ x: first.x, y: first.y + first.height + ROW_GAP });
    expect(rect(at(frame.id))).toEqual(frameAround(members().map(rect)));
    // Laid out already: the next reflow moves nothing. And it arrived quietly: the view never moved to it.
    expect(layoutSpawnTree(scene, spawnedBy, "batman")).toBeNull();
    expect(revealNode).not.toHaveBeenCalled();
  });
});

describe("a family's group and what its agents showed", () => {
  it("takes in the output its parent showed beside it, where its first sub-agent goes: it stood in the way of the group", async () => {
    const parent = at("batman");
    await batmanShowed("out", parent.x + parent.width + NODE_GAP, parent.y);
    const result = withFamilyGroup(scene, "batman", () => null, options);
    expect(result).not.toBeNull();
    const frame = result!.elements.find((e) => e.id === result!.frameId)!;
    const output = result!.elements.find((e) => e.id === "out")!;
    expect(output.frameId).toBe(frame.id);
    expect(inside(rect(output), rect(frame))).toBe(true);
  });

  it("takes in the board its parent opened beside it (open_board), attached to it", () => {
    const parent = at("batman");
    scene = [...scene, node("kanban", "board", parent.x + parent.width + NODE_GAP, parent.y, { attachedTo: "batman" })];
    const result = withFamilyGroup(scene, "batman", () => null, options);
    expect(result).not.toBeNull();
    const frame = result!.elements.find((e) => e.id === result!.frameId)!;
    const board = result!.elements.find((e) => e.id === "board")!;
    expect(board.frameId).toBe(frame.id);
    expect(inside(rect(board), rect(frame))).toBe(true);
  });

  it("leaves an output the user took out of its agent's frame where it is, in no frame: the frame does not stretch to reach it", async () => {
    const parent = at("batman");
    await batmanShowed("far", parent.x - 3000, parent.y);
    scene = scene.map((e) => (e.id === "far" ? ({ ...e, customData: { ...e.customData, keptOut: true } } as ExcalidrawElement) : e));
    const result = withFamilyGroup(scene, "batman", () => null, options)!;
    const frame = result.elements.find((e) => e.id === result.frameId)!;
    const spot = { x: parent.x + parent.width + GROUP_GAP, y: parent.y, width: parent.width, height: parent.height };
    expect(rect(frame)).toEqual(frameAround([rect(parent), spot]));
    expect(result.elements.find((e) => e.id === "far")!.frameId).toBeNull();
  });

  it("takes in an output that stands away from the family, shown before it was grouped: beside its agent, in the frame, held by it", async () => {
    const parent = at("batman");
    await batmanShowed("far", parent.x - 3000, parent.y + 2000);
    const result = withFamilyGroup(scene, "batman", () => null, options)!;
    expect(result).not.toBeNull();
    const frame = result.elements.find((e) => e.id === result.frameId)!;
    const far = result.elements.find((e) => e.id === "far")!;
    expect(far.frameId).toBe(frame.id);
    expect(inside(rect(far), rect(frame))).toBe(true);
    expect(far.x).toBe(parent.x + parent.width + NODE_GAP);
    // Not stretched across the canvas to where it stood, and the frame stays last, above its members.
    expect(frame.width).toBeLessThan(3000);
    expect(result.elements[result.elements.length - 1].id).toBe(frame.id);
  });

  it("takes in a board its parent opened away from the family, and moves with the frame: the same offset after the group is dragged", () => {
    const parent = at("batman");
    scene = [...scene, node("kanban", "board", parent.x + 5000, parent.y + 3000, { attachedTo: "batman" })];
    const result = withFamilyGroup(scene, "batman", () => null, options)!;
    const frame = result.elements.find((e) => e.id === result.frameId)!;
    const board = result.elements.find((e) => e.id === "board")!;
    expect(board.frameId).toBe(frame.id);
    expect(inside(rect(board), rect(frame))).toBe(true);
    // Excalidraw moves a frame's children with it: the board is one.
    expect(result.elements.filter((e) => e.frameId === frame.id).map((e) => e.id).sort()).toEqual(["batman", "board"]);
  });

  it("leaves a far output the user took out of its agent's frame where it is, and takes in the next one, which stands beside its agent", async () => {
    const parent = at("batman");
    await batmanShowed("far", parent.x - 3000, parent.y);
    await batmanShowed("also", parent.x + parent.width + NODE_GAP, parent.y + 900);
    scene = scene.map((e) => (e.id === "far" ? ({ ...e, customData: { ...e.customData, keptOut: true } } as ExcalidrawElement) : e));
    const result = withFamilyGroup(scene, "batman", () => null, options)!;
    const frame = result.elements.find((e) => e.id === result.frameId)!;
    expect(result.elements.find((e) => e.id === "far")!.frameId).toBeNull();
    expect(result.elements.find((e) => e.id === "also")!.frameId).toBe(frame.id);
  });

  it("makes the group all the same when a far output is locked: it stays where it is, outside, rather than moving what the user holds", async () => {
    const parent = at("batman");
    await batmanShowed("far", parent.x - 3000, parent.y + 2000);
    scene = scene.map((e) => (e.id === "far" ? ({ ...e, locked: true } as ExcalidrawElement) : e));
    const result = withFamilyGroup(scene, "batman", () => null, options);
    expect(result).not.toBeNull();
    expect(result!.elements.find((e) => e.id === "far")).toMatchObject({ frameId: null, x: parent.x - 3000, y: parent.y + 2000 });
  });

  it("keeps the parent's output in the group as spawn_agent adds sub-agents, inside its frame, no sub-agent on it", async () => {
    const parent = at("batman");
    await batmanShowed("out", parent.x + parent.width + NODE_GAP, parent.y);
    for (const task of ["One", "Two", "Three", "Four", "Five"]) {
      await spawnAgent("batman", { task });
      const frames = scene.filter((e) => e.type === "frame" && !e.isDeleted);
      expect(frames, task).toHaveLength(1);
      const output = at("out");
      expect(output.frameId, task).toBe(frames[0].id);
      expect(inside(rect(output), rect(frames[0])), task).toBe(true);
      const children = scene.filter((e) => !e.isDeleted && spawnedBy(e.id) === "batman");
      for (const child of children) expect(overlap(child, output), `${task}: ${child.id}`).toBe(0);
    }
  });
});

describe("a family's group and its neighbours", () => {
  const frameOf = (result: { elements: ExcalidrawElement[]; frameId: string }) => result.elements.find((e) => e.id === result.frameId)!;
  const of = (result: { elements: ExcalidrawElement[] }, id: string) => result.elements.find((e) => e.id === id)!;
  /** Where the parent's first sub-agent goes: right of it, the flowchart's gap away. */
  const spotRightOf = (parent: ExcalidrawElement) => ({ x: parent.x + parent.width + GROUP_GAP, y: parent.y });

  it("moves a neighbour right of the parent, where its first sub-agent goes, out of the way, right or down, and frames the family", () => {
    const spot = spotRightOf(at("batman"));
    scene = [...scene, node("terminal", "joker", spot.x, spot.y)];
    const result = withFamilyGroup(scene, "batman", () => null, options)!;
    expect(result).not.toBeNull();
    const frame = frameOf(result);
    // The frame last, above its members, as Excalidraw keeps it, though something moved.
    expect(result.elements[result.elements.length - 1].id).toBe(frame.id);
    expect(of(result, "batman").frameId).toBe(frame.id);
    const joker = of(result, "joker");
    expect(joker.frameId).toBeNull();
    // The smallest move that clears the frame: just past its right edge, a group's gap away, on its row.
    expect({ x: joker.x, y: joker.y }).toEqual({ x: frame.x + frame.width + GROUP_GAP, y: spot.y });
  });

  it("keeps two neighbours in their order as they make room, apart", () => {
    const spot = spotRightOf(at("batman"));
    scene = [...scene, node("terminal", "joker", spot.x, spot.y), node("terminal", "penguin", spot.x + 720 + NODE_GAP, spot.y)];
    const result = withFamilyGroup(scene, "batman", () => null, options)!;
    const frame = frameOf(result);
    const [joker, penguin] = [of(result, "joker"), of(result, "penguin")];
    expect(joker.x).toBeLessThan(penguin.x);
    // The second keeps its place beside the first: the gap between them as it was.
    expect(penguin.x - (joker.x + joker.width)).toBe(NODE_GAP);
    expect(penguin.y).toBe(joker.y);
    for (const e of [joker, penguin]) expect(overlap(e, frame), e.id).toBe(0);
  });

  it("never moves a neighbour into another group where it lands: that group makes room in turn, whole", () => {
    const spot = spotRightOf(at("batman"));
    const family = frameAround([rect(at("batman")), { ...spot, width: 720, height: 440 }]);
    // Clear of the family's frame, but where the neighbour it pushes lands.
    const robinAt = { x: family.x + family.width + GROUP_GAP + 40, y: spot.y };
    const other = createGroupFrame(frameAround([{ ...robinAt, width: 720, height: 440 }]), "Gotham", { role: "general", pantheon: "greek" }) as unknown as ExcalidrawElement;
    expect(overlap(other, family)).toBe(0);
    scene = [...scene, node("terminal", "joker", spot.x, spot.y), { ...node("terminal", "robin", robinAt.x, robinAt.y), frameId: other.id }, other];
    const result = withFamilyGroup(scene, "batman", () => null, options)!;
    expect(result).not.toBeNull();
    const [joker, robin, gotham] = [of(result, "joker"), of(result, "robin"), of(result, other.id)];
    expect(joker.frameId).toBeNull();
    expect(overlap(joker, gotham)).toBe(0);
    expect(overlap(joker, frameOf(result))).toBe(0);
    expect(robin.frameId).toBe(other.id);
    expect({ dx: robin.x - robinAt.x, dy: robin.y - robinAt.y }).toEqual({ dx: gotham.x - other.x, dy: gotham.y - other.y });
  });

  it("never pulls in a neighbour that stands in another group: that group moves whole, its member still in it", () => {
    const spot = spotRightOf(at("batman"));
    const other = createGroupFrame(frameAround([{ ...spot, width: 720, height: 440 }]), "Gotham", { role: "general", pantheon: "greek" }) as unknown as ExcalidrawElement;
    scene = [...scene, { ...node("terminal", "robin", spot.x, spot.y), frameId: other.id }, other];
    const result = withFamilyGroup(scene, "batman", () => null, options)!;
    expect(result).not.toBeNull();
    const frame = frameOf(result);
    const [robin, gotham] = [of(result, "robin"), of(result, other.id)];
    expect(robin.frameId).toBe(other.id);
    expect(inside(rect(robin), rect(gotham))).toBe(true);
    expect({ dx: robin.x - spot.x, dy: robin.y - spot.y }).toEqual({ dx: gotham.x - other.x, dy: gotham.y - other.y });
    expect(overlap(gotham, frame)).toBe(0);
    expect(result.elements.filter((e) => e.frameId === frame.id).map((e) => e.id)).toEqual(["batman"]);
  });

  it("gives no group when the room would move what the user holds: a node they drag, pinned or locked; a folded group's terminal holds nothing", () => {
    const spot = spotRightOf(at("batman"));
    const joker = node("terminal", "joker", spot.x, spot.y);
    expect(withFamilyGroup([...scene, { ...joker, customData: { ...joker.customData, pinned: true } }], "batman", () => null, options)).toBeNull();
    expect(withFamilyGroup([...scene, { ...joker, locked: true }], "batman", () => null, options)).toBeNull();
    expect(withFamilyGroup([...scene, joker], "batman", () => null, { ...options, isDragged: (id) => id === "joker" })).toBeNull();
    const folded = createGroupFrame(frameAround([{ ...spot, width: 720, height: 440 }]), "Gotham", { role: "general", pantheon: "greek" }) as unknown as ExcalidrawElement;
    const foldedGroup = { ...folded, customData: withGroupFolded(folded.customData, true) } as ExcalidrawElement;
    expect(withFamilyGroup([...scene, { ...joker, frameId: folded.id, locked: true }, foldedGroup], "batman", () => null, options)).not.toBeNull();
  });

  it("frames the family as spawn_agent opens a sub-agent with a neighbour where it goes: the neighbour clear of the frame and of the sub-agent", async () => {
    const spot = spotRightOf(at("batman"));
    scene = [...scene, node("terminal", "joker", spot.x, spot.y)];
    await spawnAgent("batman", { task: "One" });
    const frames = scene.filter((e) => e.type === "frame" && !e.isDeleted);
    expect(frames).toHaveLength(1);
    const [child] = scene.filter((e) => spawnedBy(e.id) === "batman");
    expect(child.frameId).toBe(frames[0].id);
    expect(at("joker").frameId).toBeNull();
    expect(overlap(at("joker"), frames[0])).toBe(0);
    expect(overlap(at("joker"), child)).toBe(0);
  });
});

describe("a Fleet's family", () => {
  async function fleet(mission?: { board: string }) {
    await nodesStore.getState().create("fleet", {
      workspaceId: "w1",
      kind: "fleet",
      payload: { name: "Fleet", session: fleetSession("Fleet", { cwd: "C:/code", shell: "pwsh" }), ...(mission ? { mission: { ...NEW_MISSION, ...mission } } : {}) },
    });
    scene = [...scene, node("fleet", "fleet", 0, 3000)];
  }
  const framesNow = () => scene.filter((e) => e.type === "frame" && !e.isDeleted);

  it("frames the Fleet with its ad-hoc sub-agents, the second in the same group, laid out as their flowchart", async () => {
    await fleet();
    await spawnAgent("fleet", { task: "One" });
    await spawnAgent("fleet", { task: "Two" });
    expect(framesNow()).toHaveLength(1);
    const [frame] = framesNow();
    const children = scene.filter((e) => !e.isDeleted && spawnedBy(e.id) === "fleet");
    expect(children).toHaveLength(2);
    for (const e of [at("fleet"), ...children]) {
      expect(e.frameId, e.id).toBe(frame.id);
      expect(inside(rect(e), rect(frame)), e.id).toBe(true);
    }
    expect({ x: children[0].x, y: children[0].y }).toEqual(spotRightOfFleet());
    expect(layoutSpawnTree(scene, spawnedBy, "fleet")).toBeNull();
    function spotRightOfFleet() {
      const f = at("fleet");
      return { x: f.x + f.width + GROUP_GAP, y: f.y };
    }
  });

  it("leaves its docked mission's board out of the group, docked beside the Fleet under it", async () => {
    await fleet({ board: "board" });
    const f = at("fleet");
    const dock = f.x + f.width + GROUP_GAP;
    scene = [...scene, node("kanban", "board", dock, f.y)];
    await spawnAgent("fleet", { task: "One" });
    const [frame] = framesNow();
    expect(frame).toBeDefined();
    expect(at("fleet").frameId).toBe(frame.id);
    const board = at("board");
    expect(board.frameId).toBeNull();
    expect(board.x).toBe(dock);
    expect(overlap(board, frame)).toBe(0);
    expect(board.y).toBeGreaterThan(frame.y + frame.height);
  });
});
