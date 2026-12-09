// @vitest-environment happy-dom
import type { ExcalidrawArrowElement, ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { createNodeElement, NODE_SIZE } from "@/canvas/nodeElement";
import { GROUP_GAP, PADDING, PADDING_BOTTOM, PADDING_TOP } from "@/agents/groupLayout";
import { groupInfoOf } from "@/canvas/groups";
import { isLaunching } from "@/agents/spawnFamily";
import { addTerminal, removeNodes } from "@/agents/terminals";
import { IN_VIEW, quietly } from "@/agents/arrivals";
import { isSpawnWire, isWire, withBoardLink } from "@/agents/wires";
import { emptyBoard, addCard } from "@/kanban/board";
import { addTaskCards, boardChoices, chosenBoard, linkedBoards, NEW_BOARD, plannableCards, releaseBoards, setMissionBoard } from "@/kanban/fleetBoards";
import { readMission } from "./mission";
import type { KanbanPayload, TerminalPayload } from "@/nodes/types";
import { readKanbanPayload, readTerminalPayload } from "@/nodes/types";
import { isManagerNode, nodesStore, terminalOf } from "@/store/nodes";
import { isAgentNode } from "@/agents/agentState";
import { workspacesStore } from "@/store/workspaces";
import { addTeamMember, boardSpot, keepTeamFrame, managerCenter, managerPayload, removeManager, setUpBoard, teamFrameOf, undoSetup } from "./manager";
import { missionOf, missionRunner } from "./store";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/nodes/terminal/registry", () => ({ stopTerminal: vi.fn(), markForAutostart: vi.fn(), quietFor: vi.fn(() => 0), freshText: vi.fn(() => "") }));
vi.mock("@/agents/spawnTree", () => ({ reflowSpawnTree: vi.fn(() => true) }));
vi.mock("@/agents/terminals", () => ({ addTerminal: vi.fn(), removeNodes: vi.fn(), removeFromStoredScene: vi.fn() }));
// The workspace's scene, on screen: what the setup reads and writes.
let scene: ExcalidrawElement[] = [];
vi.mock("@/agents/sceneAccess", () => ({
  sceneAccess: vi.fn(() => ({
    shown: true,
    elements: () => scene,
    write: (elements: readonly ExcalidrawElement[]) => (scene = [...elements]),
  })),
}));
vi.mock("./store", async (importOriginal) => ({ ...(await importOriginal<typeof import("./store")>()), fleetShown: vi.fn(() => true) }));

const session: TerminalPayload = { title: "Chef", name: "Chef", agent: "claude", cwd: "C:/code/proj", shell: "pwsh", command: "", sessionId: "s0", role: "orchestrator", accountId: "work", model: "opus", effort: "high" };
const at = (kind: "fleet" | "kanban" | "terminal", x: number, y: number, id: string) => {
  const { width, height } = NODE_SIZE[kind];
  return { ...createNodeElement(kind, { x: x + width / 2, y: y + height / 2 }), id };
};
const wires = () => scene.filter((e) => !e.isDeleted && e.type === "arrow" && isWire(e)) as ExcalidrawArrowElement[];
const joined = (a: string, b: string) => wires().some((w) => [w.startBinding?.elementId, w.endBinding?.elementId].sort().join() === [a, b].sort().join());
const element = (id: string) => scene.find((e) => e.id === id && !e.isDeleted)!;

async function fleet(mission: Record<string, unknown> = {}) {
  await nodesStore.getState().create("chef", {
    workspaceId: "w1",
    kind: "fleet",
    payload: { name: "Chef", session, mission: { state: "lancement", maxAgents: 4, members: [], name: "Auth", ...mission } },
  });
}

beforeEach(() => {
  mockIPC(() => undefined);
  vi.clearAllMocks();
  nodesStore.setState({ nodes: {} });
  workspacesStore.setState({ activeId: "w1" });
  scene = [at("fleet", 0, 0, "chef")];
  let made = 0;
  // A terminal joins the scene where it is asked for, as addTerminal places one in free space.
  vi.mocked(addTerminal).mockImplementation(async (workspaceId, payload, center) => {
    const id = `t${++made}`;
    await nodesStore.getState().create(id, { workspaceId, kind: "terminal", payload });
    scene = [...scene, { ...createNodeElement("terminal", center), id }];
    return id;
  });
});

describe("where the board and its Manager go", () => {
  const fleetRect = { x: 0, y: 0, width: 640, height: 760 };

  it("puts the board right of the Fleet, GROUP_GAP away, tops aligned", () => {
    expect(boardSpot(fleetRect, [])).toEqual({ x: 640 + GROUP_GAP, y: 0, ...NODE_SIZE.kanban });
  });

  it("moves it down past what stands there, a row's air kept: a group the Fleet is wired to, its own sub-agent", () => {
    const group = { x: 700, y: -20, width: 800, height: 600 };
    const spot = boardSpot(fleetRect, [group]);
    expect(spot.x).toBe(640 + GROUP_GAP);
    expect(spot.y).toBeGreaterThan(group.y + group.height);
  });

  it("keeps the board out from under an occupied lane: left of it when there is room, else where it was (audit 3 F-20)", () => {
    // The lane covers everything right of x = 900, at any height (agents/laneCover.ts): the board would land behind it.
    const lane = { x: 900, y: -100, width: 400, height: 1000 };
    const clear = boardSpot(fleetRect, [fleetRect], NODE_SIZE.kanban.width, [lane]);
    expect(clear.x + clear.width).toBeLessThanOrEqual(lane.x);
    expect(boardSpot(fleetRect, [])).toEqual({ x: 640 + GROUP_GAP, y: 0, ...NODE_SIZE.kanban });
    // No lane in the way of its spot: it stays right of the Fleet.
    expect(boardSpot(fleetRect, [], NODE_SIZE.kanban.width, [{ x: 5000, y: 0, width: 400, height: 900 }])).toEqual({ x: 640 + GROUP_GAP, y: 0, ...NODE_SIZE.kanban });
  });

  it("puts the Manager under the board in its team's group: the frame's left edge on the board's, its top GROUP_GAP below it", () => {
    const board = { x: 736, y: 0, ...NODE_SIZE.kanban };
    expect(managerCenter(board)).toEqual({ x: 736 + PADDING + NODE_SIZE.terminal.width / 2, y: 400 + GROUP_GAP + PADDING_TOP + NODE_SIZE.terminal.height / 2 });
  });
});

describe("setUpBoard at the go-ahead", () => {
  it("makes a board beside the Fleet, linked to it, and the Manager under it, wired Fleet–Board–Manager", async () => {
    await fleet();
    const setup = await setUpBoard("chef", "w1", missionOf(nodesStore.getState().nodes.chef)!, "claude", quietly("mission"));
    expect(setup).toMatchObject({ boardMade: true, managerMade: true });
    const board = nodesStore.getState().nodes[setup.boardId];
    expect(board?.kind).toBe("kanban");
    const payload = board!.payload as KanbanPayload;
    expect(payload.columns.map((c) => c.title)).toEqual(["To do", "In progress", "Done"]);
    // Linked to the Fleet: its cards follow the mission, its first column is the mission's to-do.
    expect(payload.orchestrator).toEqual({ nodeId: "chef", columnId: payload.columns[0].id });
    expect(element(setup.boardId)).toMatchObject({ x: 640 + GROUP_GAP, y: 0 });
    // The Manager: a terminal under the board, in a group of its own, its team's, the frame's left edge on the board's.
    const manager = element(setup.managerId);
    const frame = teamFrameOf(scene, setup.managerId)!;
    expect(frame).toMatchObject({ name: "Mission Auth", x: element(setup.boardId).x, y: NODE_SIZE.kanban.height + GROUP_GAP });
    expect(groupInfoOf(frame)).toMatchObject({ role: "general" });
    expect(manager.x).toBe(frame.x + PADDING);
    expect(manager.y).toBe(frame.y + PADDING_TOP);
    expect(frame.height).toBe(PADDING_TOP + NODE_SIZE.terminal.height + PADDING_BOTTOM);
    // Excalidraw keeps a frame above its members.
    expect(scene.findIndex((e) => e.id === frame.id)).toBeGreaterThan(scene.findIndex((e) => e.id === setup.managerId));
    expect(isManagerNode(setup.managerId)).toBe(true);
    // An agent like any other for every count (rail, tabs, home card).
    expect(isAgentNode(nodesStore.getState().nodes[setup.managerId])).toBe(true);
    expect(joined("chef", setup.boardId)).toBe(true);
    expect(joined(setup.boardId, setup.managerId)).toBe(true);
    // Recorded at once: a launch tried again finds them; the team's lines go to the Manager from now on.
    expect(missionOf(nodesStore.getState().nodes.chef)).toMatchObject({ board: setup.boardId, manager: setup.managerId, boardMade: true });
    expect(missionRunner("chef")).toBe(setup.managerId);
    expect(vi.mocked(addTerminal).mock.calls[0][4]).toEqual(quietly("mission"));
  });

  it("brings the Manager into view with its board, so the view that shows it keeps the board off the lane (audit 3 F-20)", async () => {
    await fleet();
    const setup = await setUpBoard("chef", "w1", missionOf(nodesStore.getState().nodes.chef)!, "claude", IN_VIEW);
    expect(vi.mocked(addTerminal).mock.calls[0][4]).toEqual({ reveal: true, alongside: [setup.boardId] });
  });

  it("reuses the board the mission was planned from (Plan with the fleet), where the user put it", async () => {
    await fleet();
    const handed: KanbanPayload = { columns: [{ id: "backlog", title: "Backlog", cardIds: [] }], cards: {}, orchestrator: { nodeId: "chef", columnId: "backlog" } };
    await nodesStore.getState().create("k1", { workspaceId: "w1", kind: "kanban", payload: handed });
    scene = [...scene, at("kanban", 2000, 1000, "k1")];
    const setup = await setUpBoard("chef", "w1", missionOf(nodesStore.getState().nodes.chef)!, "claude", quietly("mission"));
    expect(setup).toMatchObject({ boardId: "k1", boardMade: false });
    expect(scene.filter((e) => e.type === "embeddable" && e.customData?.kind === "kanban")).toHaveLength(1);
    expect(element("k1")).toMatchObject({ x: 2000, y: 1000 });
    expect(element(setup.managerId).y).toBe(1000 + NODE_SIZE.kanban.height + GROUP_GAP + PADDING_TOP);
    expect(missionOf(nodesStore.getState().nodes.chef)?.boardMade).toBeUndefined();
  });

  it("finds the board and the Manager a launch cut short left, and makes no second one", async () => {
    await fleet();
    const first = await setUpBoard("chef", "w1", missionOf(nodesStore.getState().nodes.chef)!, "claude", quietly("mission"));
    const again = await setUpBoard("chef", "w1", missionOf(nodesStore.getState().nodes.chef)!, "claude", quietly("mission"));
    expect(again).toEqual({ boardId: first.boardId, boardMade: false, managerId: first.managerId, managerMade: false });
    expect(addTerminal).toHaveBeenCalledTimes(1);
    expect(wires()).toHaveLength(2);
    expect(missionOf(nodesStore.getState().nodes.chef)?.boardMade).toBe(true);
  });

  it("forgets the board it made and dropped when the Manager has nothing to start on: no mission points at a board gone", async () => {
    // A Fleet without its session: the Manager's terminal cannot be made.
    await nodesStore.getState().create("chef", { workspaceId: "w1", kind: "fleet", payload: { name: "Chef", mission: { state: "lancement", maxAgents: 4, members: [], name: "Auth" } } });
    await expect(setUpBoard("chef", "w1", missionOf(nodesStore.getState().nodes.chef)!, "claude", quietly("mission"))).rejects.toThrow();
    expect(removeNodes).toHaveBeenCalledOnce();
    const mission = missionOf(nodesStore.getState().nodes.chef);
    expect(mission?.board).toBeUndefined();
    expect(mission?.boardMade).toBeUndefined();
  });

  it("takes back what a failed launch made: the Manager and a new board, never a board the user handed over", async () => {
    await fleet();
    const setup = await setUpBoard("chef", "w1", missionOf(nodesStore.getState().nodes.chef)!, "claude", quietly("mission"));
    const frame = teamFrameOf(scene, setup.managerId)!;
    undoSetup("chef", "w1", setup);
    // The Manager's group goes with it: made with it, it holds nothing else.
    expect(removeNodes).toHaveBeenCalledWith([setup.managerId, frame.id, setup.boardId]);
    expect(missionOf(nodesStore.getState().nodes.chef)).not.toHaveProperty("manager", expect.anything());
    expect(missionOf(nodesStore.getState().nodes.chef)?.board).toBeUndefined();
    vi.mocked(removeNodes).mockClear();
    undoSetup("chef", "w1", { boardId: "k1", boardMade: false, managerId: "m9", managerMade: true });
    expect(removeNodes).toHaveBeenCalledWith(["m9"]);
  });
});

describe("the Manager's terminal", () => {
  it("runs on the Fleet's CLI, in its folder, shell and account, with its model and effort, and the night's permission", async () => {
    await fleet({ permission: "work" });
    const payload = managerPayload("chef", missionOf(nodesStore.getState().nodes.chef)!, "claude", "Manager")!;
    expect(payload).toMatchObject({ name: "Manager", title: "Manager · Auth", agent: "claude", cwd: "C:/code/proj", shell: "pwsh", accountId: "work", model: "opus", effort: "high", permission: "work", role: "manager", fleet: "chef" });
    expect(payload.sessionId).toEqual(expect.any(String));
    expect(payload.sessionId).not.toBe("s0");
  });

  it("runs on Codex for a Codex Fleet, without a Claude model", async () => {
    await fleet();
    nodesStore.getState().update("chef", { session: { ...session, agent: "codex", model: "opus" } });
    const payload = managerPayload("chef", missionOf(nodesStore.getState().nodes.chef)!, "codex", "Manager")!;
    expect(payload).toMatchObject({ agent: "codex", role: "manager", fleet: "chef" });
    expect(payload.sessionId).toBeUndefined();
  });

  describe("of a typed mission (its scratch folder, --add-dir)", () => {
    const scratch = "C:/Temp/dummyplane/p1/x/auth";

    it("is granted the mission's scratch folder, read from the store at the go-ahead", async () => {
      await fleet({ folders: { reports: "docs/audits/auth", scratch } });
      const payload = managerPayload("chef", missionOf(nodesStore.getState().nodes.chef)!, "claude", "Manager")!;
      expect(payload.addDirs).toEqual([scratch]);
    });

    it("is granted the folder the store holds now, whatever the mission it was handed: the go-ahead sets it after that one was read", async () => {
      await fleet();
      const handed = missionOf(nodesStore.getState().nodes.chef)!;
      expect(managerPayload("chef", handed, "claude", "Manager")).not.toHaveProperty("addDirs");
      nodesStore.getState().update("chef", { mission: { ...handed, folders: { scratch } } });
      expect(managerPayload("chef", handed, "claude", "Manager")!.addDirs).toEqual([scratch]);
    });

    it("is granted the folder on Codex too, and nothing on a CLI that takes none nor on a mission without a scratch folder", async () => {
      await fleet({ folders: { scratch } });
      expect(managerPayload("chef", missionOf(nodesStore.getState().nodes.chef)!, "codex", "Manager")).toHaveProperty("addDirs", [scratch]);
      expect(managerPayload("chef", missionOf(nodesStore.getState().nodes.chef)!, "aider", "Manager")).not.toHaveProperty("addDirs");
      nodesStore.setState({ nodes: {} });
      await fleet({ folders: { reports: "docs/audits/auth" } });
      expect(managerPayload("chef", missionOf(nodesStore.getState().nodes.chef)!, "claude", "Manager")).not.toHaveProperty("addDirs");
    });

    it("is left without a grant while the mission is only drafted or planned", async () => {
      for (const state of ["redaction", "plan"]) {
        nodesStore.setState({ nodes: {} });
        await fleet({ state, folders: { scratch } });
        expect(managerPayload("chef", missionOf(nodesStore.getState().nodes.chef)!, "claude", "Manager")).not.toHaveProperty("addDirs");
      }
    });
  });

  it("is named Manager, numbered when the workspace has one already", async () => {
    await fleet();
    await nodesStore.getState().create("old", { workspaceId: "w1", kind: "terminal", payload: { ...session, role: undefined, name: "Manager" } });
    const setup = await setUpBoard("chef", "w1", missionOf(nodesStore.getState().nodes.chef)!, "claude", quietly("mission"));
    expect(terminalOf(nodesStore.getState().nodes[setup.managerId])?.name).toBe("Manager 2");
  });

  it("survives a restart as a Manager; a Manager without its Fleet reads as a plain agent", () => {
    const saved = JSON.parse(JSON.stringify({ ...session, role: "manager", fleet: "chef" }));
    expect(readTerminalPayload(saved)).toMatchObject({ role: "manager", fleet: "chef" });
    expect(readTerminalPayload({ ...saved, fleet: undefined })?.role).toBeUndefined();
    const mission = readMission(JSON.parse(JSON.stringify({ state: "en_cours", maxAgents: 4, members: [], manager: "m1", board: "b1", boardMade: true })));
    expect(mission).toMatchObject({ manager: "m1", board: "b1", boardMade: true });
    // A task whose card the mission added keeps that mark (`cardMade`), a task without a card none.
    const marked = readMission(JSON.parse(JSON.stringify({ state: "en_cours", maxAgents: 4, members: [], queue: [{ title: "A", brief: "b", budgetMin: 5, card: "c1", cardMade: true }, { title: "B", brief: "b", budgetMin: 5, card: "c2" }, { title: "C", brief: "b", budgetMin: 5, cardMade: true }], plan: [{ title: "D", brief: "b", budgetMin: 5, agent: "nouveau", card: "c3", cardMade: true }] })));
    expect(marked?.queue?.map((t) => [t.title, t.cardMade])).toEqual([["A", true], ["B", undefined], ["C", undefined]]);
    expect(marked?.plan?.[0].cardMade).toBe(true);
    // A mission saved before Managers existed reads as before: its Fleet runs it.
    expect(readMission({ state: "en_cours", maxAgents: 4, members: [], frameId: "f1" })).not.toHaveProperty("manager");
  });
});

describe("a team agent under its Manager", () => {
  it("opens as the Manager's sub-agent, with its task, a spawn wire from the Manager, held until its sub-task is typed", async () => {
    await fleet();
    const setup = await setUpBoard("chef", "w1", missionOf(nodesStore.getState().nodes.chef)!, "claude", quietly("mission"));
    const payload: TerminalPayload = { title: "Robin", name: "Robin", agent: "claude", cwd: "C:/w/robin", shell: "default", command: "" };
    const id = (await addTeamMember("w1", setup.managerId, payload, "Login", quietly("mission")))!;
    expect(terminalOf(nodesStore.getState().nodes[id])).toMatchObject({ spawnedBy: setup.managerId, task: "Login", cwd: "C:/w/robin" });
    const wire = wires().find((w) => w.endBinding?.elementId === id)!;
    expect(wire.startBinding?.elementId).toBe(setup.managerId);
    expect(isSpawnWire(wire)).toBe(true);
    expect(isLaunching(id)).toBe(true);
    // In its Manager's group, before its frame: the tree's reflow lays it out there and grows the frame around it.
    const frame = teamFrameOf(scene, setup.managerId)!;
    expect(element(id).frameId).toBe(frame.id);
    expect(scene.findIndex((e) => e.id === id)).toBeLessThan(scene.findIndex((e) => e.id === frame.id));
  });
});

describe("the mission keeps its team's group", () => {
  const payload: TerminalPayload = { title: "Robin", name: "Robin", agent: "claude", cwd: "C:/w/robin", shell: "default", command: "", };

  it("records it when the Manager's group is made, and again when a launch is tried again, and forgets it with the Manager", async () => {
    await fleet();
    const setup = await setUpBoard("chef", "w1", missionOf(nodesStore.getState().nodes.chef)!, "claude", quietly("mission"));
    const frame = teamFrameOf(scene, setup.managerId)!;
    expect(missionOf(nodesStore.getState().nodes.chef)?.teamFrame).toBe(frame.id);
    // A saved mission reads it back.
    expect(readMission(JSON.parse(JSON.stringify(missionOf(nodesStore.getState().nodes.chef))))?.teamFrame).toBe(frame.id);
    nodesStore.getState().update("chef", { mission: { ...missionOf(nodesStore.getState().nodes.chef)!, teamFrame: undefined } });
    await setUpBoard("chef", "w1", missionOf(nodesStore.getState().nodes.chef)!, "claude", quietly("mission"));
    expect(missionOf(nodesStore.getState().nodes.chef)?.teamFrame).toBe(frame.id);
    undoSetup("chef", "w1", setup);
    expect(missionOf(nodesStore.getState().nodes.chef)?.teamFrame).toBeUndefined();
  });

  it("puts a new agent in it when the Manager is closed and nobody else stands there: by the id, not by who is in it", async () => {
    await fleet();
    const setup = await setUpBoard("chef", "w1", missionOf(nodesStore.getState().nodes.chef)!, "claude", quietly("mission"));
    const frame = teamFrameOf(scene, setup.managerId)!;
    // The Manager closed, as a restart leaves it: its element gone, the group empty.
    scene = scene.filter((e) => e.id !== setup.managerId).map((e) => (e.id === frame.id ? { ...e, boundElements: [] } : e));
    const id = (await addTeamMember("w1", setup.managerId, payload, "Login", quietly("mission")))!;
    expect(element(id).frameId).toBe(frame.id);
    expect(scene.filter((e) => e.type === "frame" && !e.isDeleted)).toHaveLength(1);
  });

  it("keeps the id of a mission started before it was kept, found once its Fleet or Manager runs after a restart", async () => {
    await fleet();
    const setup = await setUpBoard("chef", "w1", missionOf(nodesStore.getState().nodes.chef)!, "claude", quietly("mission"));
    const frame = teamFrameOf(scene, setup.managerId)!;
    nodesStore.getState().update("chef", { mission: { ...missionOf(nodesStore.getState().nodes.chef)!, teamFrame: undefined } });
    keepTeamFrame("chef");
    expect(missionOf(nodesStore.getState().nodes.chef)?.teamFrame).toBe(frame.id);
  });
});

describe("the team's group at the mission's clean-up", () => {
  it("goes with the Manager once the team left it, and stays while an agent still stands in it", async () => {
    await fleet();
    const setup = await setUpBoard("chef", "w1", missionOf(nodesStore.getState().nodes.chef)!, "claude", quietly("mission"));
    const frame = teamFrameOf(scene, setup.managerId)!;
    removeManager("chef");
    expect(removeNodes).toHaveBeenLastCalledWith([setup.managerId, frame.id]);
    // A team agent's own sub-agent left open by the mission's end: the group stays with it.
    scene = [...scene.filter((e) => e.id !== frame.id), { ...createNodeElement("terminal", { x: 0, y: 0 }), id: "kid", frameId: frame.id }, frame];
    removeManager("chef");
    expect(removeNodes).toHaveBeenLastCalledWith([setup.managerId]);
  });
});

describe("the board wired to the Fleet runs its mission (A8)", () => {
  const col = (board: KanbanPayload, n: number) => board.columns[n].id;
  const payloadOf = (id: string) => nodesStore.getState().nodes[id]!.payload as KanbanPayload;
  const kanbans = () => scene.filter((e) => !e.isDeleted && e.type === "embeddable" && e.customData?.kind === "kanban");
  /** A board of the user's with cards in two columns, put on the canvas and wired to the Fleet with "+ Link". */
  async function wired(id: string, opts: { cards?: boolean; orchestrator?: { nodeId: string; columnId: string }; title?: string; wire?: boolean } = {}) {
    let board = emptyBoard(["Backlog", "Doing", "Done"]);
    if (opts.cards) {
      board = addCard(board, col(board, 0), { title: "First", notes: "", priority: "none" });
      board = addCard(board, col(board, 0), { title: "Second", notes: "", priority: "none" });
      board = addCard(board, col(board, 1), { title: "Third", notes: "", priority: "none" });
    }
    await nodesStore.getState().create(id, { workspaceId: "w1", kind: "kanban", payload: { ...board, ...(opts.title ? { title: opts.title } : {}), ...(opts.orchestrator ? { orchestrator: opts.orchestrator } : {}) } });
    scene = [...scene, at("kanban", 2000, 1000 + 1000 * kanbans().length, id)];
    if (opts.wire !== false) scene = withBoardLink(scene, "chef", id);
    return board;
  }
  const run = () => setUpBoard("chef", "w1", missionOf(nodesStore.getState().nodes.chef)!, "claude", quietly("mission"));

  it("uses the board wired with + Link: no board node made, the Fleet linked to its first column, its cards left alone", async () => {
    await fleet();
    const before = await wired("k1", { cards: true });
    const setup = await run();
    expect(setup).toMatchObject({ boardId: "k1", boardMade: false, managerMade: true });
    expect(kanbans()).toHaveLength(1);
    expect(payloadOf("k1").orchestrator).toEqual({ nodeId: "chef", columnId: col(before, 0) });
    expect(payloadOf("k1").columns).toEqual(before.columns);
    expect(payloadOf("k1").cards).toEqual(before.cards);
    expect(linkedBoards("chef").map((b) => b.nodeId)).toEqual(["k1"]);
    // Not the mission's own: its failure never drops it, and its cards are the user's.
    expect(missionOf(nodesStore.getState().nodes.chef)).toMatchObject({ board: "k1" });
    expect(missionOf(nodesStore.getState().nodes.chef)?.boardMade).toBeUndefined();
    // The user's wire is the Fleet's link: no second one; the Manager hangs under the board.
    expect(wires()).toHaveLength(2);
    expect(joined("chef", "k1")).toBe(true);
    expect(joined("k1", setup.managerId)).toBe(true);
    expect(element(setup.managerId).y).toBeGreaterThan(element("k1").y + NODE_SIZE.kanban.height);
  });

  it("adds the mission's cards after the cards the board holds, in its first column", async () => {
    await fleet();
    const before = await wired("k1", { cards: true });
    await run();
    const tasks: { title: string; brief: string; card?: string }[] = [{ title: "Login", brief: "Do it" }, { title: "Logout", brief: "Do it too" }];
    const [a, b] = addTaskCards("chef", tasks);
    const after = payloadOf("k1");
    expect(after.columns[0].cardIds.slice(0, 2)).toEqual(before.columns[0].cardIds);
    expect(after.columns[0].cardIds.slice(2)).toEqual([a.card, b.card]);
    expect(after.columns[1].cardIds).toEqual(before.columns[1].cardIds);
    for (const id of Object.keys(before.cards)) expect(after.cards[id]).toEqual(before.cards[id]);
  });

  it("makes a new board when the user picks \"New board\", the wired one untouched", async () => {
    await fleet({ state: "plan" });
    await wired("k1", { cards: true });
    expect(setMissionBoard("chef", NEW_BOARD)).toBe(true);
    const setup = await run();
    expect(setup.boardId).not.toBe("k1");
    expect(setup.boardMade).toBe(true);
    expect(kanbans()).toHaveLength(2);
    expect(payloadOf("k1").orchestrator).toBeUndefined();
    expect(missionOf(nodesStore.getState().nodes.chef)).toMatchObject({ board: setup.boardId, boardMade: true });
  });

  it("makes one with no board wired, as it did", async () => {
    await fleet({ state: "plan" });
    expect(boardChoices("chef")).toEqual([{ id: NEW_BOARD, title: "New board" }]);
    const setup = await run();
    expect(setup.boardMade).toBe(true);
    expect(kanbans()).toHaveLength(1);
  });

  it("uses the board the user picked among several wired, and the first by default", async () => {
    await fleet({ state: "plan" });
    await wired("k1");
    await wired("k2");
    expect(setMissionBoard("chef", "k2")).toBe(true);
    expect((await run()).boardId).toBe("k2");
    expect(payloadOf("k1").orchestrator).toBeUndefined();
    // Again, with nothing picked: the first.
    nodesStore.setState({ nodes: {} });
    scene = [at("fleet", 0, 0, "chef")];
    await fleet({ state: "plan" });
    await wired("k1");
    await wired("k2");
    expect((await run()).boardId).toBe("k1");
  });

  it("falls back to the default when the board picked was deleted since", async () => {
    await fleet({ state: "plan" });
    await wired("k1");
    await wired("k2");
    setMissionBoard("chef", "k2");
    scene = scene.map((e) => (e.id === "k2" ? { ...e, isDeleted: true } : e));
    expect(chosenBoard("chef")).toBe("k1");
    expect((await run()).boardId).toBe("k1");
  });

  it("an overnight run starts on the wired board without anyone asking", async () => {
    await fleet({ state: "plan", overnight: true, autoLaunch: true });
    await wired("k1", { cards: true });
    const setup = await run();
    expect(setup).toMatchObject({ boardId: "k1", boardMade: false });
    expect(kanbans()).toHaveLength(1);
  });

  it("keeps a handed board's own column as the mission's to-do, and changes nothing on it", async () => {
    await fleet();
    const board = await wired("k1", { wire: false });
    const orchestrator = { nodeId: "chef", columnId: col(board, 1) };
    nodesStore.getState().update("k1", { orchestrator });
    const setup = await run();
    expect(setup).toMatchObject({ boardId: "k1", boardMade: false });
    expect(setup.linked).toBeUndefined();
    expect(payloadOf("k1").orchestrator).toEqual(orchestrator);
  });

  it("gives the board back as it was when the launch fails, and keeps the node", async () => {
    // A Fleet without its session: the Manager's terminal cannot be made.
    await nodesStore.getState().create("chef", { workspaceId: "w1", kind: "fleet", payload: { name: "Chef", mission: { state: "lancement", maxAgents: 4, members: [], name: "Auth" } } });
    const before = await wired("k1", { cards: true, orchestrator: { nodeId: "other", columnId: "gone" } });
    await expect(run()).rejects.toThrow();
    expect(removeNodes).not.toHaveBeenCalled();
    expect(payloadOf("k1").orchestrator).toEqual({ nodeId: "other", columnId: "gone" });
    expect(payloadOf("k1").cards).toEqual(before.cards);
    expect(missionOf(nodesStore.getState().nodes.chef)?.board).toBeUndefined();
  });

  it("takes back the link and the mission's pointer, never the board, when a later step of the launch fails", async () => {
    await fleet();
    await wired("k1", { cards: true });
    const setup = await run();
    expect(payloadOf("k1").orchestrator).toBeDefined();
    undoSetup("chef", "w1", setup);
    expect(payloadOf("k1").orchestrator).toBeUndefined();
    expect(removeNodes).not.toHaveBeenCalledWith(expect.arrayContaining(["k1"]));
    expect(nodesStore.getState().nodes.k1).toBeDefined();
    expect(missionOf(nodesStore.getState().nodes.chef)?.board).toBeUndefined();
  });

  it("keeps a board a cut-short launch made, even when the user picks New board since", async () => {
    await fleet({ state: "plan" });
    const first = await run();
    await wired("k1");
    setMissionBoard("chef", NEW_BOARD);
    const again = await run();
    expect(again).toMatchObject({ boardId: first.boardId, boardMade: false });
    expect(kanbans().map((e) => e.id)).toEqual(expect.arrayContaining([first.boardId]));
    expect(kanbans()).toHaveLength(2);
  });

  describe("boardChoices and setMissionBoard", () => {
    it("lists the boards handed or wired to the Fleet, the default first, and New board last", async () => {
      await fleet({ state: "plan" });
      await wired("k2", { title: "Sprint" });
      await wired("k1", { wire: false, orchestrator: { nodeId: "chef", columnId: "x" } });
      await wired("k3");
      // The board handed with "Plan with the fleet" first, then the wired ones in the order they were drawn; an untitled one is "Kanban".
      expect(boardChoices("chef")).toEqual([
        { id: "k1", title: "Kanban" },
        { id: "k2", title: "Sprint" },
        { id: "k3", title: "Kanban" },
        { id: NEW_BOARD, title: "New board" },
      ]);
      expect(chosenBoard("chef")).toBe("k1");
    });

    it("leaves out a board another Fleet's mission under way runs, and a board that is gone", async () => {
      await fleet({ state: "plan" });
      await wired("k1");
      await wired("k2");
      await nodesStore.getState().create("other", { workspaceId: "w1", kind: "fleet", payload: { name: "Other", mission: { state: "en_cours", maxAgents: 4, members: [], board: "k1" } } });
      expect(boardChoices("chef").map((c) => c.id)).toEqual(["k2", NEW_BOARD]);
      scene = scene.map((e) => (e.id === "k2" ? { ...e, isDeleted: true } : e));
      expect(boardChoices("chef").map((c) => c.id)).toEqual([NEW_BOARD]);
    });

    it("records the choice only before the go-ahead, and only a board it can run on", async () => {
      await fleet({ state: "plan" });
      await wired("k1");
      expect(setMissionBoard("chef", "nope")).toBe(false);
      expect(missionOf(nodesStore.getState().nodes.chef)?.boardChoice).toBeUndefined();
      expect(setMissionBoard("chef", "k1")).toBe(true);
      expect(missionOf(nodesStore.getState().nodes.chef)?.boardChoice).toBe("k1");
      expect(chosenBoard("chef")).toBe("k1");
      expect(setMissionBoard("chef", NEW_BOARD)).toBe(true);
      expect(chosenBoard("chef")).toBe(NEW_BOARD);
      nodesStore.getState().update("chef", { mission: { ...missionOf(nodesStore.getState().nodes.chef)!, state: "en_cours" } });
      expect(setMissionBoard("chef", "k1")).toBe(false);
      expect(missionOf(nodesStore.getState().nodes.chef)?.boardChoice).toBe(NEW_BOARD);
    });

    it("survives a restart before the go-ahead", () => {
      expect(readMission({ state: "plan", members: [], boardChoice: "k1" })?.boardChoice).toBe("k1");
      expect(readMission({ state: "plan", members: [] })?.boardChoice).toBeUndefined();
    });
  });

  describe("a board the mission made, and the link its end clears (A8b)", () => {
    /** A board an earlier mission made: wired to the Fleet, its link already cleared by that mission's end. */
    async function left(id: string) {
      await wired(id, { cards: true });
      nodesStore.getState().update(id, { missionMade: true });
    }

    it("marks the board it makes, which a restart reads back, and no board of the user's", async () => {
      await fleet();
      const made = await run();
      expect(payloadOf(made.boardId).missionMade).toBe(true);
      expect(readKanbanPayload(JSON.parse(JSON.stringify(payloadOf(made.boardId)))).missionMade).toBe(true);
      expect(readKanbanPayload({ columns: [], cards: {} }).missionMade).toBeUndefined();
      nodesStore.setState({ nodes: {} });
      scene = [at("fleet", 0, 0, "chef")];
      await fleet();
      await wired("k1");
      await run();
      expect(payloadOf("k1").missionMade).toBeUndefined();
    });

    it("ranks a mission-made board after the user's, whichever wire is older, and takes it when it is the only one", async () => {
      await fleet({ state: "plan" });
      await left("old");
      expect(boardChoices("chef").map((c) => c.id)).toEqual(["old", NEW_BOARD]);
      expect(chosenBoard("chef")).toBe("old");
      // The user wires theirs later: it is the default, the old mission's board second.
      await wired("mine");
      expect(boardChoices("chef").map((c) => c.id)).toEqual(["mine", "old", NEW_BOARD]);
      expect(chosenBoard("chef")).toBe("mine");
      expect((await run()).boardId).toBe("mine");
    });

    it("keeps the boards handed to the Fleet first, a mission-made one handed again too, then the user's, the mission-made ones last", async () => {
      await fleet({ state: "plan" });
      await left("old");
      await wired("k2");
      await wired("k3", { wire: false, orchestrator: { nodeId: "chef", columnId: "x" } });
      expect(boardChoices("chef").map((c) => c.id)).toEqual(["k3", "k2", "old", NEW_BOARD]);
      // "Plan with the fleet" on the old board hands it again: that is the user's word.
      nodesStore.getState().update("old", { orchestrator: { nodeId: "chef", columnId: "x" } });
      expect(boardChoices("chef").map((c) => c.id)).toEqual(["old", "k3", "k2", NEW_BOARD]);
    });

    it("clears the link of every board handed to the Fleet, no other Fleet's, and a board the user wires later is then the default", async () => {
      await fleet();
      const made = await run();
      await wired("k2", { wire: false, orchestrator: { nodeId: "chef", columnId: "x" } });
      await wired("k3", { wire: false, orchestrator: { nodeId: "other", columnId: "x" } });
      expect(linkedBoards("chef").map((b) => b.nodeId).sort()).toEqual([made.boardId, "k2"].sort());
      // Before it, the board the mission made stays handed, and so first.
      await wired("mine");
      expect(chosenBoard("chef")).toBe(made.boardId);
      releaseBoards("chef");
      expect(linkedBoards("chef")).toEqual([]);
      expect(payloadOf(made.boardId).orchestrator).toBeUndefined();
      expect(payloadOf("k2").orchestrator).toBeUndefined();
      expect(payloadOf("k3").orchestrator).toEqual({ nodeId: "other", columnId: "x" });
      // The mission's board is still wired, and still its own: after the user's.
      expect(missionOf(nodesStore.getState().nodes.chef)?.board).toBe(made.boardId);
      // k2 was only handed, never wired: it is no choice once the link is gone.
      expect(boardChoices("chef").map((c) => c.id)).toEqual(["mine", made.boardId, NEW_BOARD]);
      expect(chosenBoard("chef")).toBe("mine");
    });

    it("the cards a first plan may name are those of the handed boards and of the board the go-ahead would use", async () => {
      await fleet({ state: "plan" });
      const first = await wired("k1", { cards: true });
      const second = await wired("k2", { cards: true });
      expect(plannableCards("chef")).toEqual(Object.keys(first.cards));
      setMissionBoard("chef", "k2");
      expect(plannableCards("chef")).toEqual(Object.keys(second.cards));
      // A handed board's cards too, whichever board the pick is.
      nodesStore.getState().update("k1", { orchestrator: { nodeId: "chef", columnId: col(first, 0) } });
      expect(chosenBoard("chef")).toBe("k2");
      expect(plannableCards("chef")).toEqual([...Object.keys(first.cards), ...Object.keys(second.cards)]);
      // A new board is made: the wired board's cards are the user's.
      setMissionBoard("chef", NEW_BOARD);
      expect(plannableCards("chef")).toEqual(Object.keys(first.cards));
    });
  });
});
