// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { groupInfoOf, type Rect } from "@/canvas/groups";
import { createNodeElement, nodeLink, type NodeKind } from "@/canvas/nodeElement";
import { emptyBoard } from "@/kanban/board";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { arrangedElements } from "./arrange";
import { anchorsOf } from "./attachments";
import { overlap, PADDING_BOTTOM, ROW_GAP } from "./groupLayout";
import { leftGroup } from "./groups";
import { spawnAgent } from "./spawn";
import { reflowSpawnTree, spawnedBy } from "./spawnTree";

/**
 * Survival of an output and a Kanban board that stand in a group's frame (their `frameId` is the frame's) through the
 * canvas's re-layouts: a sub-agent that spawns or closes, Arrange of the group alone or of the whole canvas, another
 * member leaving. Written against the current code, to say whether something takes them out of the frame.
 */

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

/** The workspace's scene, stored (not on screen): spawn_agent and the tree's reflow both write it. */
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

/** A node element standing at (`x`, `y`), the size its kind has, the way a scene holds it. */
const node = (kind: NodeKind, id: string, x: number, y: number, fields: Partial<ExcalidrawElement> = {}) => {
  const base = createNodeElement(kind, { x: 0, y: 0 }) as unknown as ExcalidrawElement;
  return { ...base, id, x, y, link: nodeLink(kind, id), ...fields } as ExcalidrawElement;
};

const rect = (e: Rect): Rect => ({ x: e.x, y: e.y, width: e.width, height: e.height });
const at = (id: string) => scene.find((e) => e.id === id);
const inside = (item: Rect, frame: Rect) => item.x >= frame.x && item.y >= frame.y && item.x + item.width <= frame.x + frame.width && item.y + item.height <= frame.y + frame.height;
const random = () => Math.floor(Math.random() * 2 ** 31);

const OUTPUT = "output-1";
const BOARD = "board-1";
const ITEMS = [OUTPUT, BOARD] as const;

/** The group's frame, which the first sub-agent's spawn made around Batman and it. */
const groupFrame = () => scene.find((e) => e.type === "frame" && !e.isDeleted && groupInfoOf(e) !== null)!;
const subAgents = () => scene.filter((e) => !e.isDeleted && spawnedBy(e.id) === "batman");

/** What each item is in: the frame it names and whether it lies whole inside the group's frame, with the rects for the failure's sake. */
function standing(frameId: string) {
  const frame = groupFrame();
  const state = Object.fromEntries(
    ITEMS.map((id) => {
      const e = at(id);
      return [id, { frameId: e?.frameId ?? null, inside: e ? inside(e, frame) : false }];
    }),
  );
  const where = { frame: { id: frame.id, ...rect(frame) }, output: at(OUTPUT) && rect(at(OUTPUT)!), board: at(BOARD) && rect(at(BOARD)!) };
  return { state, where, expected: Object.fromEntries(ITEMS.map((id) => [id, { frameId, inside: true }])) };
}

/** Both items still in the group, whole inside its frame: one failure message names where they and the frame stand. */
function expectItemsInGroup(frameId: string, step: string) {
  const { state, where, expected } = standing(frameId);
  expect(state, `${step}: ${JSON.stringify(where)}`).toEqual(expected);
}

const spawn = async (task: string) => {
  const result = await spawnAgent("batman", { task });
  expect(result.error, result.text).toBeUndefined();
};

/**
 * Batman, in no group, spawns one sub-agent: the family's group forms. An output (shown by Batman) and a Kanban board then
 * stand in its frame, below Batman, one under the other, and the frame is grown by hand around them with some padding.
 */
async function groupWithItems(where: "clear of the sub-agents" | "in the next sub-agent's slot" = "clear of the sub-agents"): Promise<{ frameId: string; first: string }> {
  await spawn("One");
  const frame = groupFrame();
  const batman = at("batman")!;
  const first = subAgents()[0];
  const outputTop = batman.y + batman.height + ROW_GAP;
  // Off the grid Arrange would give them (a few tens of units out), so an Arrange has something to move. Clear of the column
  // the sub-agents take right of Batman (x 816 on), a spawn's layout has no reason to push them; in the slot the next sub-agent
  // would take (under the first one), the output is an obstacle the layout and the group's free cell must go around.
  const inTheWay = where === "in the next sub-agent's slot";
  const output = inTheWay ? node("output", OUTPUT, first.x, first.y + first.height + ROW_GAP, { frameId: frame.id }) : node("output", OUTPUT, batman.x + 24, outputTop + 20, { frameId: frame.id });
  const board = node("kanban", BOARD, batman.x + 60, inTheWay ? outputTop + 20 : output.y + output.height + ROW_GAP - 2, { frameId: frame.id });
  await nodesStore.getState().create(OUTPUT, { workspaceId: "w1", kind: "output", payload: { title: "Result", source: "batman", ui: "Text('done')", updatedAt: 1 } });
  await nodesStore.getState().create(BOARD, { workspaceId: "w1", kind: "kanban", payload: emptyBoard(["To do", "Done"]) });
  // Some padding under the board, more than the grid's own.
  const bottom = Math.max(board.y + board.height, output.y + output.height) + PADDING_BOTTOM + 40;
  const grown = { ...frame, height: Math.max(frame.height, bottom - frame.y), version: frame.version + 1, versionNonce: random() } as ExcalidrawElement;
  // Excalidraw keeps a frame last, above what it holds.
  scene = [...scene.filter((e) => e.id !== frame.id), output, board, grown];
  expectItemsInGroup(frame.id, "set-up");
  return { frameId: frame.id, first: first.id };
}

beforeEach(async () => {
  mockIPC(() => undefined);
  nodesStore.setState({ nodes: {} });
  await nodesStore.getState().create("batman", { workspaceId: "w1", kind: "terminal", payload: terminal("Batman") });
  scene = [node("terminal", "batman", 0, 0)];
});

describe("an output and a board in a group's frame", () => {
  it("stay in the frame, whole inside it, when another sub-agent spawns", async () => {
    const { frameId } = await groupWithItems();
    await spawn("Two");
    expect(subAgents()).toHaveLength(2);
    expectItemsInGroup(frameId, "after the second sub-agent");
  });

  it("stay in the frame, whole inside it, when the output stands in the slot the next sub-agent would take", async () => {
    const { frameId } = await groupWithItems("in the next sub-agent's slot");
    await spawn("Two");
    expect(subAgents()).toHaveLength(2);
    expectItemsInGroup(frameId, "after the second sub-agent");
    await spawn("Three");
    expect(subAgents()).toHaveLength(3);
    expectItemsInGroup(frameId, "after the third sub-agent");
    // The sub-agents went around the output (the layout pushed them past it) and stayed in the group, none of them on an item.
    expect(subAgents().map((e) => e.frameId)).toEqual(subAgents().map(() => frameId));
    for (const agent of subAgents()) for (const id of ITEMS) expect(overlap(agent, at(id)!), `${agent.id} over ${id}`).toBe(0);
  });

  it("stay in the frame, whole inside it, when a third and a fourth sub-agent spawn and the frame grows", async () => {
    const { frameId } = await groupWithItems();
    await spawn("Two");
    await spawn("Three");
    expectItemsInGroup(frameId, "after the third sub-agent");
    await spawn("Four");
    expect(subAgents()).toHaveLength(4);
    expectItemsInGroup(frameId, "after the fourth sub-agent");
  });

  it("stay in the frame, whole inside it, when the group alone is arranged", async () => {
    const { frameId } = await groupWithItems();
    const arranged = arrangedElements({ elements: scene, parentOf: spawnedBy, isMinimized: () => false, attachedTo: anchorsOf(scene), only: [frameId] });
    expect(arranged, "Arrange of the group moved something (the items stand off its grid)").not.toBeNull();
    scene = arranged!.elements;
    expectItemsInGroup(frameId, "after Arrange of the group");
  });

  it("stay in the frame, whole inside it, when the whole canvas is arranged, another terminal standing loose elsewhere", async () => {
    const { frameId } = await groupWithItems();
    // Left of the group at its top: it reads first, so the whole group (frame and members) moves right to make way for it.
    const before = rect(groupFrame());
    scene = [...scene.filter((e) => e.id !== frameId), node("terminal", "loose", -3000, before.y), groupFrame()];
    const arranged = arrangedElements({ elements: scene, parentOf: spawnedBy, isMinimized: () => false, attachedTo: anchorsOf(scene) });
    expect(arranged, "Arrange of the whole canvas moved something").not.toBeNull();
    scene = arranged!.elements;
    expect(groupFrame().x, "the group moved as a block, away from where it stood").not.toBe(before.x);
    expect(at("batman")!.x, "its terminal went with it").not.toBe(0);
    expect(arranged!.movedNodeIds.has(BOARD), "the board moved with it").toBe(true);
    expectItemsInGroup(frameId, "after Arrange of the whole canvas");
  });

  it("stay in the frame, whole inside it, when another member of the group leaves it", async () => {
    const { frameId, first } = await groupWithItems();
    const left = leftGroup(scene, first);
    expect(left, "the sub-agent was in the group").not.toBeNull();
    scene = [...left!];
    expect(at(first)?.frameId, "the member that left is out").toBeNull();
    expectItemsInGroup(frameId, "after a member left");
  });

  it("stay in the frame, whole inside it, when a sub-agent closes and the tree closes up", async () => {
    const { frameId, first } = await groupWithItems();
    await spawn("Two");
    expect(subAgents()).toHaveLength(2);
    // Closed: its element is deleted, its record stays (spawnedBy still names it).
    scene = scene.map((e) => (e.id === first ? ({ ...e, isDeleted: true, version: e.version + 1 } as ExcalidrawElement) : e));
    reflowSpawnTree("w1", first);
    expect(subAgents()).toHaveLength(1);
    expectItemsInGroup(frameId, "after a sub-agent closed");
  });
});
