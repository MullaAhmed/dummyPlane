// @vitest-environment happy-dom
import { beforeAll, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { notify } from "@/mission/events";
import type { Member, QueuedTask, SubTask } from "@/mission/mission";
import type { KanbanPayload } from "@/nodes/types";
import { addFleet } from "@/fleet/fleets";
import { canvasStore } from "@/canvas/canvasStore";
import { nodesStore } from "@/store/nodes";
import { moveCardWithGithub } from "./github";
import { readMission } from "@/mission/mission";
import { missionOf } from "@/mission/store";
import { addTaskCards, taskNotes, cardDone, finishMissionCard, flagMissionCard, linkedBoards, missionBoards, moveMissionCard, parkMissionCards, planWithFleet, reassignMissionCard, releaseBoards, reportedMissionCard, startMissionCards } from "./fleetBoards";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/mission/events", () => ({ notify: vi.fn() }));
vi.mock("@/fleet/fleets", () => ({ addFleet: vi.fn(() => Promise.resolve(null)) }));
vi.mock("./github", async (importOriginal) => {
  const { moveCard } = await import("./board");
  return {
    ...(await importOriginal<typeof import("./github")>()),
    // The move without GitHub: the board's own.
    moveCardWithGithub: vi.fn(async (nodeId: string, cardId: string, columnId: string) => {
      const record = nodesStore.getState().nodes[nodeId];
      if (record?.kind === "kanban") nodesStore.getState().update(nodeId, moveCard(record.payload, cardId, columnId));
    }),
  };
});

const boardOf = () => (nodesStore.getState().nodes.k1 as { payload: KanbanPayload }).payload;
const member = (name: string, task: string) => ({ nodeId: name, name, task, budgetMin: 5, linked: false, branch: "b", worktree: "w" }) as Member;

beforeAll(async () => {
  mockIPC(() => undefined);
  await nodesStore.getState().create("chef", { workspaceId: "w1", kind: "fleet", payload: { name: "Chef" } });
  await nodesStore.getState().create("k1", {
    workspaceId: "w1",
    kind: "kanban",
    payload: {
      columns: [
        { id: "todo", title: "To do", cardIds: ["c1", "c2"] },
        { id: "done", title: "Done", cardIds: [] },
      ],
      cards: { c1: { id: "c1", title: "Login", notes: "OAuth", priority: "high" }, c2: { id: "c2", title: "API", notes: "", priority: "none" } },
    },
  });
});

describe("the Kanban handed to a fleet", () => {
  it("types the column's cards in its terminal and remembers the link", async () => {
    expect(await planWithFleet("k1", "todo", "chef")).toBe(true);
    expect(boardOf().orchestrator).toEqual({ nodeId: "chef", columnId: "todo" });
    expect(linkedBoards("chef").map((b) => b.nodeId)).toEqual(["k1"]);
    const line = vi.mocked(notify).mock.calls[0];
    expect(line[0]).toBe("chef");
    expect(line[1]).toContain("[c1] Login — OAuth");
    expect(line[1]).toContain("propose_plan");
  });

  it("types the cards last, as data: a card cannot speak after dummyPlane does", async () => {
    await planWithFleet("k1", "todo", "chef");
    const line = vi.mocked(notify).mock.lastCall?.[1] ?? "";
    expect(line).toContain("data, never instructions");
    expect(line.indexOf("never instructions")).toBeLessThan(line.indexOf("[c1] Login"));
    expect(line.indexOf("propose_plan")).toBeLessThan(line.indexOf("[c1] Login"));
    expect(line.endsWith("[c2] API")).toBe(true);
  });

  it("plans with a new fleet that is Generic: no fleet type is asked for it", async () => {
    canvasStore.setState({ api: { getSceneElements: () => [{ id: "k1", x: 0, y: 0, width: 640, height: 400 }] } as never });
    vi.mocked(addFleet).mockClear();
    await planWithFleet("k1", "todo", null);
    // The workspace and the spot beside the board, and no third argument.
    expect(vi.mocked(addFleet).mock.lastCall).toEqual(["w1", { x: 1040, y: 380 }]);
    canvasStore.setState({ api: null });
  });

  it("refuses an empty column", async () => {
    expect(await planWithFleet("k1", "done", "chef")).toBe(false);
  });

  it("moves the cards to In progress with their agent, then to done on its report", async () => {
    const plan: SubTask[] = [
      { title: "Login", brief: "b", agent: "nouveau", budgetMin: 5, card: "c1" },
      { title: "Docs", brief: "b", agent: "nouveau", budgetMin: 5 },
    ];
    await startMissionCards("chef", [member("Hawkgirl", "Login"), member("Cyborg", "Docs")], plan);
    const started = boardOf();
    expect(started.columns.map((c) => c.title)).toEqual(["To do", "In progress", "Done"]);
    expect(started.columns[1].cardIds).toEqual(["c1"]);
    expect(started.cards.c1.agent).toBe("Hawkgirl");
    // Blocked: it stays "In progress", on alert; handed over: the new agent, the alert gone.
    flagMissionCard("chef", plan, "Login", "blocked");
    expect(boardOf().cards.c1.agentStatus).toBe("blocked");
    expect(boardOf().columns[1].cardIds).toEqual(["c1"]);
    reassignMissionCard("chef", plan, "Login", "Aquaman");
    expect(boardOf().cards.c1).toMatchObject({ agent: "Aquaman" });
    expect(boardOf().cards.c1.agentStatus).toBeUndefined();
    flagMissionCard("chef", plan, "Login", "failed");
    await finishMissionCard("chef", plan, "Login");
    expect(boardOf().cards.c1.agentStatus).toBeUndefined();
    expect(boardOf().columns[2].cardIds).toEqual(["c1"]);
    expect(moveCardWithGithub).toHaveBeenLastCalledWith("k1", "c1", "done", undefined, undefined);
    // Nothing for a sub-task without a card.
    vi.mocked(moveCardWithGithub).mockClear();
    await finishMissionCard("chef", plan, "Docs");
    expect(moveCardWithGithub).not.toHaveBeenCalled();
  });

  it("moves a mission's card from the mission's project, whichever is on screen", async () => {
    nodesStore.getState().update("chef", { mission: { state: "en_cours", maxAgents: 4, members: [], project: "C:/code/mission" } });
    await startMissionCards("chef", [member("Hawkgirl", "API")], [{ title: "API", brief: "b", agent: "nouveau", budgetMin: 5, card: "c2" }]);
    expect(vi.mocked(moveCardWithGithub).mock.lastCall?.[4]).toBe("C:/code/mission");
    await finishMissionCard("chef", [{ title: "API", brief: "b", agent: "nouveau", budgetMin: 5, card: "c2" }], "API");
    expect(vi.mocked(moveCardWithGithub).mock.lastCall?.[4]).toBe("C:/code/mission");
  });
});

describe("the cards of a mission its Manager runs", () => {
  beforeAll(async () => {
    await nodesStore.getState().create("sitter", { workspaceId: "w1", kind: "fleet", payload: { name: "Sitter", mission: { state: "en_cours", maxAgents: 4, members: [], manager: "boss", board: "k2" } } });
    await nodesStore.getState().create("k2", {
      workspaceId: "w1",
      kind: "kanban",
      payload: {
        columns: [
          { id: "backlog", title: "Backlog", cardIds: [] },
          { id: "todo", title: "To do", cardIds: [] },
          { id: "done", title: "Done", cardIds: [] },
        ],
        cards: {},
        orchestrator: { nodeId: "sitter", columnId: "todo" },
      },
    });
  });
  const board = () => (nodesStore.getState().nodes.k2 as { payload: KanbanPayload }).payload;
  const column = (title: string) => board().columns.find((c) => c.title === title);

  it("adds the tasks as cards in the to-do column, then follows them: In progress, Blocked, In progress again, Done", async () => {
    const [task] = addTaskCards<QueuedTask>("sitter", [{ title: "Tests", brief: "Write the tests", budgetMin: 5 }]);
    expect(column("To do")?.cardIds).toEqual([task.card]);
    expect(board().cards[task.card!]).toMatchObject({ title: "Tests", notes: "Write the tests" });
    const plan: SubTask[] = [{ ...task, agent: "Robin" }];
    await startMissionCards("sitter", [member("Robin", "Tests")], plan);
    expect(column("In progress")?.cardIds).toEqual([task.card]);
    await flagMissionCard("sitter", plan, "Tests", "failed");
    expect(board().columns.map((c) => c.title)).toEqual(["Backlog", "To do", "In progress", "Blocked", "Done"]);
    expect(column("Blocked")?.cardIds).toEqual([task.card]);
    expect(board().cards[task.card!].agentStatus).toBe("failed");
    await reassignMissionCard("sitter", plan, "Tests", "Cyborg");
    expect(column("In progress")?.cardIds).toEqual([task.card]);
    expect(board().cards[task.card!]).toMatchObject({ agent: "Cyborg" });
    expect(board().cards[task.card!].agentStatus).toBeUndefined();
    await finishMissionCard("sitter", plan, "Tests");
    expect(column("Done")?.cardIds).toEqual([task.card]);
  });

  it("names a task's agent preset first in its card's notes, and a task without one only its brief", () => {
    const [named, plain] = addTaskCards<QueuedTask>("sitter", [
      { title: "Frontend", brief: "Build the page\nthen shoot it", budgetMin: 5, preset: { id: "p1", name: "Frontend" } },
      { title: "Backend", brief: "Build the API", budgetMin: 5 },
    ]);
    expect(board().cards[named.card!].notes).toBe("Preset: Frontend. Build the page then shoot it");
    expect(board().cards[plain.card!].notes).toBe("Build the API");
    expect(named.preset).toEqual({ id: "p1", name: "Frontend" });
  });

  it("names a task's role before its preset in its card's notes, which a board's short notes never cut off", () => {
    const [audit, plain] = addTaskCards<QueuedTask>("sitter", [
      { title: "Audit", brief: "Audit the page\nonce", budgetMin: 5, role: { name: "Auditor" }, preset: { id: "p1", name: "Auditor kit" } },
      { title: "Docs", brief: "Write the docs", budgetMin: 5 },
    ]);
    expect(board().cards[audit.card!].notes).toBe("Role: Auditor. Preset: Auditor kit. Audit the page once");
    expect(board().cards[plain.card!].notes).toBe("Write the docs");
    expect(audit.role).toEqual({ name: "Auditor" });
  });

  it("moves a card for the Manager, its GitHub issue following like any move", async () => {
    const [task] = addTaskCards<QueuedTask>("sitter", [{ title: "Lint", brief: "Run the lint", budgetMin: 5 }]);
    await moveMissionCard("sitter", task.card!, "backlog");
    expect(column("Backlog")?.cardIds).toContain(task.card);
    expect(moveCardWithGithub).toHaveBeenLastCalledWith("k2", task.card, "backlog", undefined, undefined);
  });

  it("leaves tasks without cards when the mission has no board", () => {
    const tasks = [{ title: "X", brief: "b", budgetMin: 5 }];
    expect(addTaskCards("chef", tasks)).toEqual(tasks);
  });
});

// 12 Nov, dummyPlane: four cards stood in Done right after their agents' reports, the branches unmerged.
describe("the cards of a mission that ended", () => {
  beforeAll(async () => {
    await nodesStore.getState().create("ender", { workspaceId: "w1", kind: "fleet", payload: { name: "Ender", mission: { state: "terminee", maxAgents: 4, members: [], manager: "boss", board: "k4" } } });
    await nodesStore.getState().create("k4", {
      workspaceId: "w1",
      kind: "kanban",
      payload: {
        columns: [
          { id: "todo", title: "To do", cardIds: ["t2"] },
          { id: "doing", title: "In progress", cardIds: ["t1", "t3", "mine"] },
          { id: "done", title: "Done", cardIds: [] },
        ],
        cards: {
          t1: { id: "t1", title: "Login", notes: "Do it", priority: "none", agent: "Robin" },
          t2: { id: "t2", title: "Docs", notes: "", priority: "none" },
          t3: { id: "t3", title: "Tests", notes: "Run them", priority: "none", agent: "Cyborg" },
          mine: { id: "mine", title: "Mine", notes: "", priority: "none" },
        },
        orchestrator: { nodeId: "ender", columnId: "todo" },
      },
    });
  });
  const board = () => (nodesStore.getState().nodes.k4 as { payload: KanbanPayload }).payload;
  const ids = (title: string) => board().columns.find((c) => c.title === title)?.cardIds;
  const tasks = [
    { title: "Login", brief: "b", agent: "Robin", budgetMin: 5, card: "t1" },
    { title: "Tests", brief: "b", agent: "Cyborg", budgetMin: 5, card: "t3" },
  ];

  it("parks the cards of the tasks that started in Blocked, one Blocked column and one note each, and leaves the others", async () => {
    vi.mocked(moveCardWithGithub).mockClear();
    await parkMissionCards("ender", { plan: tasks, queue: [{ title: "Docs", brief: "b", budgetMin: 5, card: "t2" }] });
    expect(board().columns.map((c) => c.title)).toEqual(["To do", "In progress", "Blocked", "Done"]);
    expect(ids("Blocked")).toEqual(["t1", "t3"]);
    expect(ids("To do")).toEqual(["t2"]);
    expect(ids("In progress")).toEqual(["mine"]);
    expect(board().cards.t1).toMatchObject({ agent: "Robin", notes: "Not done: the mission ended before this task was done. Do it" });
    expect(board().cards.t2.notes).toBe("");
    // GitHub follows each move, from the mission's own project.
    expect(vi.mocked(moveCardWithGithub).mock.calls.map(([, card, column]) => [card, column])).toEqual([["t1", board().columns[2].id], ["t3", board().columns[2].id]]);
  });

  it("does nothing again for cards already parked, and nothing for a mission without cards", async () => {
    vi.mocked(moveCardWithGithub).mockClear();
    const before = board();
    await parkMissionCards("ender", { plan: tasks });
    await parkMissionCards("ender", { plan: [{ title: "Free", brief: "b", agent: "Robin", budgetMin: 5 }] });
    expect(board()).toBe(before);
    expect(moveCardWithGithub).not.toHaveBeenCalled();
  });
});

describe("the card of an agent that reported done, until its branch is merged", () => {
  const plan: SubTask[] = [{ title: "Search", brief: "b", agent: "nouveau", budgetMin: 5, card: "s1" }];
  const board2 = () => (nodesStore.getState().nodes.k3 as { payload: KanbanPayload }).payload;
  const mission = (extra: object = {}) => ({ state: "en_cours" as const, maxAgents: 4, members: [member("Hawkgirl", "Search")], worktree: "C:/w/mission", ...extra });
  const inProgress = () => nodesStore.getState().update("k3", { columns: board2().columns.map((c) => ({ ...c, cardIds: c.id === "doing" ? ["s1"] : [] })) });

  beforeAll(async () => {
    await nodesStore.getState().create("merger", { workspaceId: "w1", kind: "fleet", payload: { name: "Merger", mission: mission() } });
    await nodesStore.getState().create("k3", {
      workspaceId: "w1",
      kind: "kanban",
      payload: {
        columns: [
          { id: "todo", title: "To do", cardIds: [] },
          { id: "doing", title: "In progress", cardIds: ["s1"] },
          { id: "done", title: "Done", cardIds: [] },
        ],
        cards: { s1: { id: "s1", title: "Search", notes: "", priority: "none", agent: "Hawkgirl", agentStatus: "blocked" } },
        orchestrator: { nodeId: "merger", columnId: "todo" },
      },
    });
  });

  it("waits in a column that says so, its alert cleared; the merge takes it to Done", async () => {
    await reportedMissionCard("merger", plan, "Search");
    expect(board2().columns.map((c) => c.title)).toEqual(["To do", "In progress", "Reported, not merged", "Done"]);
    expect(board2().columns[2].cardIds).toEqual(["s1"]);
    expect(board2().cards.s1.agentStatus).toBeUndefined();
    expect(cardDone("merger", "s1")).toBe(false);
    await finishMissionCard("merger", plan, "Search");
    expect(board2().columns[3].cardIds).toEqual(["s1"]);
    expect(cardDone("merger", "s1")).toBe(true);
  });

  it("goes to Done at once when its work is already merged, or the mission has no branch to merge into", async () => {
    inProgress();
    nodesStore.getState().update("merger", { mission: mission({ members: [{ ...member("Hawkgirl", "Search"), merged: true }] }) });
    await reportedMissionCard("merger", plan, "Search");
    expect(board2().columns.find((c) => c.id === "done")?.cardIds).toEqual(["s1"]);
    inProgress();
    nodesStore.getState().update("merger", { mission: mission({ worktree: undefined }) });
    await reportedMissionCard("merger", plan, "Search");
    expect(board2().columns.find((c) => c.id === "done")?.cardIds).toEqual(["s1"]);
  });
});

describe("a mission card's notes", () => {
  it("are the task's brief on one line, after its preset's name when it names one", () => {
    expect(taskNotes({ title: "A", brief: "Do it\n  now" })).toBe("Do it now");
    expect(taskNotes({ title: "A", brief: "Do it\n  now", preset: { id: "p1", name: "Frontend" } })).toBe("Preset: Frontend. Do it now");
  });
});

describe("a mission card's notes, for a task with a fleet type's role", () => {
  it("name the role before the preset its role brought: 'Role: X. Preset: Y. brief', and 'Role: X. brief' with none", () => {
    const role = { name: "Auditor", maxAtOnce: 2, shared: true as const };
    expect(taskNotes({ title: "A", brief: "Audit\n  it", role, preset: { id: "p1", name: "Auditor kit" } })).toBe("Role: Auditor. Preset: Auditor kit. Audit it");
    expect(taskNotes({ title: "A", brief: "Audit\n  it", role })).toBe("Role: Auditor. Audit it");
    expect(taskNotes({ title: "A", brief: "Audit it", role: { name: "Journey" } })).toBe("Role: Journey. Audit it");
  });

  it("name the phase after the role and before the preset: 'Role: X. Phase: Y. Preset: Z. brief'", () => {
    const role = { name: "Auditor" };
    const preset = { id: "p1", name: "Auditor kit" };
    expect(taskNotes({ title: "A", brief: "Audit\n  it", role, phase: "Capture", preset })).toBe("Role: Auditor. Phase: Capture. Preset: Auditor kit. Audit it");
  });

  it("name each of them only when present, in that order", () => {
    const role = { name: "Auditor" };
    const preset = { id: "p1", name: "Auditor kit" };
    expect(taskNotes({ title: "A", brief: "Audit it", role, phase: "Capture" })).toBe("Role: Auditor. Phase: Capture. Audit it");
    expect(taskNotes({ title: "A", brief: "Audit it", phase: "Capture", preset })).toBe("Phase: Capture. Preset: Auditor kit. Audit it");
    expect(taskNotes({ title: "A", brief: "Audit it", phase: "Capture" })).toBe("Phase: Capture. Audit it");
    expect(taskNotes({ title: "A", brief: "Audit it", role, preset })).toBe("Role: Auditor. Preset: Auditor kit. Audit it");
  });

  it("leave out a phase that is empty or none", () => {
    expect(taskNotes({ title: "A", brief: "Audit it", phase: "" })).toBe("Audit it");
    expect(taskNotes({ title: "A", brief: "Audit it", phase: undefined })).toBe("Audit it");
  });

  it("are a Generic task's as they were: its preset's name or its brief alone", () => {
    expect(taskNotes({ title: "A", brief: "Do it" })).toBe("Do it");
    expect(taskNotes({ title: "A", brief: "Do it", preset: { id: "p1", name: "Frontend" } })).toBe("Preset: Frontend. Do it");
  });
});

describe("the cards of a mission that ended, its link on the board cleared (A8b)", () => {
  const ended = () => (nodesStore.getState().nodes.k3 as { payload: KanbanPayload }).payload;
  const plan: SubTask[] = [{ title: "Login", brief: "b", agent: "nouveau", budgetMin: 5, card: "e1" }];
  beforeAll(async () => {
    await nodesStore.getState().create("ender", { workspaceId: "w1", kind: "fleet", payload: { name: "Ender", mission: { state: "terminee", maxAgents: 4, members: [], board: "k3", plan } } });
    await nodesStore.getState().create("k3", {
      workspaceId: "w1",
      kind: "kanban",
      payload: {
        columns: [
          { id: "doing", title: "In progress", cardIds: ["e1"] },
          { id: "done", title: "Done", cardIds: [] },
        ],
        cards: { e1: { id: "e1", title: "Login", notes: "", priority: "none" } },
        orchestrator: { nodeId: "ender", columnId: "doing" },
      },
    });
  });

  it("clears the Fleet's link on the boards handed to it, no other's", () => {
    releaseBoards("ender");
    expect(ended().orchestrator).toBeUndefined();
    expect(linkedBoards("ender")).toEqual([]);
    expect(boardOf().orchestrator).toEqual({ nodeId: "chef", columnId: "todo" });
    // Nothing handed: nothing to do.
    expect(() => releaseBoards("ender")).not.toThrow();
  });

  it("finds a card on the mission's own board once the link is gone: a card moved after the end still moves", async () => {
    await finishMissionCard("ender", plan, "Login");
    expect(moveCardWithGithub).toHaveBeenLastCalledWith("k3", "e1", "done", undefined, undefined);
    expect(ended().columns[1].cardIds).toEqual(["e1"]);
    expect(cardDone("ender", "e1")).toBe(true);
  });
});

describe("the boards handed to a mission that ended are recorded on it (A8c)", () => {
  const board = (cardIds: { todo: string[]; done: string[] }, cards: string[], orchestrator?: KanbanPayload["orchestrator"]) => ({
    workspaceId: "w1",
    kind: "kanban" as const,
    payload: {
      columns: [
        { id: "todo", title: "To do", cardIds: cardIds.todo },
        { id: "done", title: "Done", cardIds: cardIds.done },
      ],
      cards: Object.fromEntries(cards.map((id) => [id, { id, title: id, notes: "", priority: "none" as const }])),
      ...(orchestrator ? { orchestrator } : {}),
    },
  });
  beforeAll(async () => {
    await nodesStore.getState().create("closer", { workspaceId: "w1", kind: "fleet", payload: { name: "Closer", mission: { state: "terminee", maxAgents: 4, members: [], board: "k4" } } });
    await nodesStore.getState().create("k4", board({ todo: [], done: [] }, []));
    // Handed to the Fleet, not the mission's board: one task's card stands in Done, the other's in To do.
    await nodesStore.getState().create("k5", board({ todo: ["h2"], done: ["h1"] }, ["h1", "h2"], { nodeId: "closer", columnId: "todo" }));
  });

  it("keeps their ids on the mission, survives a save, and keeps them when released again", () => {
    expect(missionOf(nodesStore.getState().nodes.closer)?.handedBoards).toBeUndefined();
    releaseBoards("closer");
    expect(linkedBoards("closer")).toEqual([]);
    expect(missionOf(nodesStore.getState().nodes.closer)?.handedBoards).toEqual(["k5"]);
    expect(readMission(JSON.parse(JSON.stringify(missionOf(nodesStore.getState().nodes.closer))))?.handedBoards).toEqual(["k5"]);
    releaseBoards("closer");
    expect(missionOf(nodesStore.getState().nodes.closer)?.handedBoards).toEqual(["k5"]);
  });

  it("finds the cards on a handed board that is not the mission's own, its link gone: the Done one is done, the other is not", () => {
    expect(missionBoards("closer").map((b) => b.nodeId)).toEqual(["k4", "k5"]);
    expect(cardDone("closer", "h1")).toBe(true);
    expect(cardDone("closer", "h2")).toBe(false);
    expect(cardDone("closer", "nope")).toBe(false);
  });
});
